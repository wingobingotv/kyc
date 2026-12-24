"use client";
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { savePreference } from "./i18n";
import { LANGUAGE_NAMES, type Language } from "./language";

const KIND = {
  main: "bg-main text-on-main border-transparent",
  plain: "bg-transparent text-ink border-line hover:bg-raise",
  bad: "bg-transparent text-bad border-bad hover:bg-raise",
};
export const buttonClass = (kind: keyof typeof KIND = "main", small = false): string =>
  `inline-flex items-center justify-center rounded-xl border font-semibold text-center transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default ${small ? "min-h-9 px-3 text-sm" : "min-h-12 px-5"} ${KIND[kind]}`;

export function Button({ kind = "main", small, busy, className = "", children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: keyof typeof KIND; small?: boolean; busy?: boolean }): ReactNode {
  return <button type="button" {...rest} disabled={rest.disabled || busy} aria-busy={busy || undefined} className={`${buttonClass(kind, small)} ${className}`}>{children}</button>;
}

/** The heading of a new screen takes the focus, so a screen reader starts there and not at the old button. */
export function Title({ children, focus = true }: { children: ReactNode; focus?: boolean }): ReactNode {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (focus) ref.current?.focus(); }, [focus]);
  return <h1 ref={ref} tabIndex={-1} className="text-2xl font-bold leading-snug">{children}</h1>;
}

const TONE = { info: "border-s-main", warn: "border-s-warn", bad: "border-s-bad" };
export function Notice({ tone = "info", children }: { tone?: keyof typeof TONE; children: ReactNode }): ReactNode {
  return <div role={tone === "info" ? "note" : "alert"} className={`rounded-xl border-s-4 bg-raise px-4 py-3 ${TONE[tone]}`}>{children}</div>;
}

const CONTROL = "w-full min-h-12 rounded-xl border border-line bg-card px-3 text-ink aria-invalid:border-bad";
export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | undefined; children: (props: { id: string; "aria-describedby": string | undefined; "aria-invalid": true | undefined }) => ReactNode }): ReactNode {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="font-semibold">{label}</label>
      {children({ id, "aria-describedby": note ? `${id}-note` : undefined, "aria-invalid": error ? true : undefined })}
      {note ? <p id={`${id}-note`} className={`text-sm ${error ? "text-bad" : "text-soft"}`}>{note}</p> : null}
    </div>
  );
}
export const Input = (props: InputHTMLAttributes<HTMLInputElement>): ReactNode => <input {...props} className={`${CONTROL} ${props.className ?? ""}`} />;
export const Select = (props: SelectHTMLAttributes<HTMLSelectElement>): ReactNode => <select {...props} className={`${CONTROL} ${props.className ?? ""}`} />;

export function Choice({ type, name, checked, onChange, title, detail }: { type: "radio" | "checkbox"; name: string; checked: boolean; onChange: (checked: boolean) => void; title: string; detail?: string | undefined }): ReactNode {
  return (
    <label className={`flex cursor-pointer items-start gap-3 rounded-xl border bg-raise p-4 ${checked ? "border-main ring-1 ring-main" : "border-line"}`}>
      <input type={type} name={name} checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 size-5 shrink-0 accent-[var(--main)]" />
      <span className="grid gap-0.5"><span className="font-semibold">{title}</span>{detail ? <span className="text-sm text-soft">{detail}</span> : null}</span>
    </label>
  );
}

/**
 * The browser's own modal dialog. It is drawn in the top layer, above every element of the page
 * whatever its z-index, and it keeps the focus inside and gives it back. So it needs no portal.
 */
export function Dialog({ title, close, onClose, wide, children }: { title: string; close: string; onClose: () => void; wide?: boolean; children: ReactNode }): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} className={`m-auto max-h-[92dvh] w-[calc(100%-2rem)] overflow-auto rounded-2xl border border-line bg-card p-5 text-ink ${wide ? "max-w-5xl" : "max-w-lg"}`}>
      <div className="grid gap-4">
        <div className="flex items-start justify-between gap-4">
          <h2 id={id} className="text-xl font-bold">{title}</h2>
          <Button kind="plain" small onClick={onClose}>{close}</Button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export interface Column<T> {
  key: string;
  header: string;
  align?: "start" | "end";
  nowrap?: boolean;
  /** Read out but not drawn: for a column of buttons. */
  headerHidden?: boolean;
  cell: (row: T) => ReactNode;
}
/** Every list of records. On a narrow screen it scrolls sideways and keeps its headings. `rowId`: other parts of the page can lead to a row. */
export function DataTable<T>({ caption, columns, rows, rowKey, rowId, empty }: { caption: string; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; rowId?: (row: T) => string; empty: string }): ReactNode {
  if (rows.length === 0) return <p className="rounded-xl bg-raise px-4 py-3 text-soft">{empty}</p>;
  const align = (c: Column<T>): string => `${c.align === "end" ? "text-end" : "text-start"} ${c.nowrap ? "whitespace-nowrap" : ""}`;
  return (
    <div role="region" aria-label={caption} tabIndex={0} className="overflow-x-auto rounded-xl border border-line">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-raise text-soft">
          <tr>{columns.map((c) => <th key={c.key} scope="col" className={`px-3 py-2.5 font-semibold ${align(c)}`}>{c.headerHidden ? <span className="sr-only">{c.header}</span> : c.header}</th>)}</tr>
        </thead>
        <tbody>{rows.map((row) => <tr key={rowKey(row)} {...(rowId ? { id: rowId(row), tabIndex: -1 } : {})} className="border-t border-line focus:bg-raise focus:outline-2 focus:-outline-offset-2 focus:outline-main">{columns.map((c) => <td key={c.key} className={`px-3 py-2.5 align-top ${align(c)}`}>{c.cell(row)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Settings({ language, setLanguage, theme, labels }: { language: Language; setLanguage: (l: Language) => void; theme: string; labels: { language: string; light: string; dark: string } }): ReactNode {
  const [chosen, setChosen] = useState(theme);
  const change = (): void => {
    const now = chosen || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = now === "dark" ? "light" : "dark";
    document.documentElement.classList.remove("light", "dark");
    document.documentElement.classList.add(next);
    savePreference("kyc_theme", next);
    setChosen(next);
  };
  return (
    <div className="flex items-center gap-2">
      <select aria-label={labels.language} value={language} onChange={(e) => setLanguage(e.target.value as Language)} className="min-h-9 rounded-lg border border-line bg-card px-2 text-sm">
        {Object.entries(LANGUAGE_NAMES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>
      <button type="button" onClick={change} aria-label={`${labels.light} / ${labels.dark}`} title={`${labels.light} / ${labels.dark}`} className="grid size-9 cursor-pointer place-items-center rounded-lg border border-line text-lg leading-none"><span aria-hidden>◐</span></button>
    </div>
  );
}
