"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, Choice, DataTable, Dialog, Field, Input, Notice, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { Code, Failure, Status, useLoad } from "./load";
import { useMe, usePageTitle } from "./Shell";

/** `panel`: an administrator of the platform's own panel. Such a person acts through the platform and has no address, password or authenticator here. */
export interface StaffMember { id: string; name: string; email: string | null; panel: boolean; role: string; active: boolean; locked: boolean; me: boolean; last_sign_in: string | null; open_cases: number; created_at: string }
interface Access { password: string; authenticator: string }
const ROLES = ["REVIEWER", "SENIOR_REVIEWER", "COMPLIANCE", "TENANT_ADMIN"] as const;
/** Someone who works in the platform's panel reviews there, and nothing else. */
const PANEL_ROLES: readonly string[] = ["REVIEWER", "SENIOR_REVIEWER"];

export function Staff(): ReactNode {
  const { t } = useI18n();
  const { may } = useMe();
  usePageTitle(t("staff.title"));
  return may.settings ? <List /> : <Notice tone="warn">{t("error.FORBIDDEN")}</Notice>;
}

type Signs = StaffMember & { email: string };
type Open = { what: "add" } | { what: "change"; person: StaffMember } | { what: "renew"; person: Signs } | { what: "access"; name: string; email: string; access: Access };
function List(): ReactNode {
  const { t, code, date, number } = useI18n();
  const { data, failure, reload } = useLoad<StaffMember[]>("/admin/staff");
  const [open, setOpen] = useState<Open | null>(null);
  const close = (): void => setOpen(null);
  const title = open === null ? "" : open.what === "add" ? t("staff.add") : open.what === "access" ? t("staff.access", { name: open.name }) : `${t(open.what === "change" ? "change" : "staff.renew")}: ${open.person.name}`;
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-3xl"><Title>{t("staff.title")}</Title><p className="text-soft">{t("staff.text")}</p></div>
        <Button onClick={() => setOpen({ what: "add" })}>{t("staff.add")}</Button>
      </div>
      <Failure failure={failure} retry={reload} />
      {data ? (
        <DataTable
          caption={t("staff.title")} rows={data} rowKey={(a) => a.id} empty="–"
          columns={[
            { key: "name", header: t("staff.name"), cell: (a) => <><bdi className="font-semibold">{a.name}</bdi>{a.me ? <span className="text-soft"> ({t("staff.me")})</span> : null}<br />{a.email === null ? <span className="text-sm text-soft">{t("staff.panel")}</span> : <Code>{a.email}</Code>}</> },
            { key: "role", header: t("staff.role"), nowrap: true, cell: (a) => code("role", a.role) },
            { key: "state", header: t("status"), nowrap: true, cell: (a) => (a.active ? a.locked ? <Status value="RETRY">{t("staff.locked")}</Status> : <Status value="PASSED">{t("staff.active")}</Status> : <Status value="OFF">{t("staff.closed")}</Status>) },
            { key: "last", header: t("staff.last"), nowrap: true, cell: (a) => (a.last_sign_in ? date(a.last_sign_in, true) : a.panel ? "–" : t("staff.never")) },
            { key: "cases", header: t("staff.cases"), align: "end", cell: (a) => number(a.open_cases) },
            { key: "do", header: t("actions"), headerHidden: true, align: "end", nowrap: true, cell: (a) => (a.me ? null : (
              <span className="inline-flex gap-2">
                <Button kind="plain" small aria-label={`${t("change")}: ${a.name}`} onClick={() => setOpen({ what: "change", person: a })}>{t("change")}</Button>
                {a.email === null ? null : <Button kind="plain" small aria-label={`${t("staff.renew")}: ${a.name}`} onClick={() => setOpen({ what: "renew", person: { ...a, email: a.email! } })}>{t("staff.renew")}</Button>}
              </span>
            )) },
          ]}
        />
      ) : failure ? null : <p role="status" className="text-soft">{t("loading")}</p>}
      {open ? (
        <Dialog title={title} close={t("close")} onClose={close}>
          {open.what === "add" ? <Add onDone={(person, access) => { reload(); setOpen({ what: "access", ...person, access }); }} />
            : open.what === "change" ? <Change person={open.person} onDone={() => { reload(); close(); }} />
              : open.what === "renew" ? <Renew person={open.person} onDone={(access) => { reload(); setOpen({ what: "access", name: open.person.name, email: open.person.email, access }); }} />
                : <ShowAccess email={open.email} access={open.access} />}
        </Dialog>
      ) : null}
    </>
  );
}

function Roles({ value, onChange, panel = false }: { value: string; onChange: (role: string) => void; panel?: boolean }): ReactNode {
  const { t, code } = useI18n();
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 font-semibold">{t("staff.role")}</legend>
      {ROLES.filter((r) => !panel || PANEL_ROLES.includes(r)).map((r) => <Choice key={r} type="radio" name="role" checked={value === r} onChange={() => onChange(r)} title={code("role", r)} detail={t(`staff.role.${r}`)} />)}
    </fieldset>
  );
}

function Add({ onDone }: { onDone: (person: { name: string; email: string }, access: Access) => void }): ReactNode {
  const { t } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  const [form, setForm] = useState({ name: "", email: "", role: "REVIEWER" });
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    run(async () => {
      const person = { name: form.name.trim(), email: form.email.trim() };
      onDone(person, await api.post<Access>("/admin/staff", { ...person, role: form.role }));
    });
  };
  return (
    <form onSubmit={submit} className="grid gap-4">
      <Field label={t("staff.name")} hint={t("staff.name.hint")}>{(p) => <Input {...p} dir="auto" required maxLength={120} autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
      <Field label={t("email")} error={failure?.details.some((d) => d.field === "email") ? t("staff.email.refused") : undefined}>{(p) => <Input {...p} type="email" dir="ltr" required maxLength={254} autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
      <Roles value={form.role} onChange={(role) => setForm({ ...form, role })} />
      <Failure failure={failure} />
      <Button type="submit" busy={busy} className="justify-self-start">{t("staff.add")}</Button>
    </form>
  );
}

function Change({ person, onDone }: { person: StaffMember; onDone: () => void }): ReactNode {
  const { t } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  const [form, setForm] = useState({ role: person.role, active: person.active });
  return (
    <form onSubmit={(e) => { e.preventDefault(); run(async () => { await api.post(`/admin/staff/${person.id}`, form); onDone(); }); }} className="grid gap-4">
      {person.panel ? <Notice>{t("staff.panel.text")}</Notice> : null}
      <Roles value={form.role} onChange={(role) => setForm({ ...form, role })} panel={person.panel} />
      <Choice type="checkbox" name="active" checked={form.active} onChange={(active) => setForm({ ...form, active })} title={t("staff.active")} detail={t("staff.active.detail")} />
      <Failure failure={failure} />
      <Button type="submit" busy={busy} className="justify-self-start">{t("settings.save")}</Button>
    </form>
  );
}

function Renew({ person, onDone }: { person: Signs; onDone: (access: Access) => void }): ReactNode {
  const { t } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  return (
    <>
      <p>{t("staff.renew.text")}</p>
      <Failure failure={failure} />
      <Button busy={busy} className="justify-self-start" onClick={() => run(async () => onDone(await api.post<Access>(`/admin/staff/${person.id}/access`)))}>{t("staff.renew")}</Button>
    </>
  );
}

/** The only time that anybody sees these. They are in this dialog's memory and nowhere else. */
function ShowAccess({ email, access }: { email: string; access: Access }): ReactNode {
  const { t } = useI18n();
  const key = new URL(access.authenticator).searchParams.get("secret") ?? "";
  const rows: [string, string][] = [[t("email"), email], [t("password"), access.password], [t("staff.key"), key.replace(/(.{4})(?=.)/g, "$1 ")]];
  return (
    <>
      <Notice tone="warn">{t("staff.once")}</Notice>
      <dl className="grid gap-3">{rows.map(([name, value]) => <div key={name}><dt className="text-sm text-soft">{name}</dt><dd className="select-all"><Code>{value}</Code></dd></div>)}</dl>
      <p className="text-sm text-soft">{t("staff.key.hint")}</p>
    </>
  );
}
