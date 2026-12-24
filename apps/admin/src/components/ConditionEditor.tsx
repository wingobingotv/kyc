"use client";
import type { ReactNode } from "react";
import { Button, Input, Select } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { newFact, newGroup, OPERATORS, SIGN, type Draft, type DraftFact, type DraftGroup, type FactType } from "./condition";

const DEEPEST = 4;

/** A group of comparisons, and of other groups. The same component draws each level. */
export function ConditionEditor({ group, known, onChange, onRemove, level = 1 }: { group: DraftGroup; known: { name: string; type: FactType }[]; onChange: (g: DraftGroup) => void; onRemove?: () => void; level?: number }): ReactNode {
  const { t } = useI18n();
  const replace = (part: Draft, by: Draft | null): void => onChange({ ...group, parts: group.parts.flatMap((p) => (p === part ? (by ? [by] : []) : [p])) });
  return (
    <fieldset className="grid gap-3 rounded-xl border border-line p-3 *:min-w-0">
      <legend className="sr-only">{t("rule.condition")}</legend>
      <div className="flex flex-wrap items-center gap-3">
        <Select aria-label={t("rule.match")} value={group.match} onChange={(e) => onChange({ ...group, match: e.target.value as DraftGroup["match"] })} className="max-w-72">
          <option value="all">{t("rule.match.all")}</option>
          <option value="any">{t("rule.match.any")}</option>
        </Select>
        {onRemove ? <Button kind="plain" small onClick={onRemove}>{t("rule.removeGroup")}</Button> : null}
      </div>
      {group.parts.map((part) => ("match" in part
        ? <ConditionEditor key={part.id} group={part} known={known} level={level + 1} onChange={(g) => replace(part, g)} onRemove={() => replace(part, null)} />
        : <FactRow key={part.id} part={part} known={known} onChange={(f) => replace(part, f)} onRemove={group.parts.length > 1 ? () => replace(part, null) : undefined} />))}
      <div className="flex flex-wrap gap-2">
        <Button kind="plain" small onClick={() => onChange({ ...group, parts: [...group.parts, newFact()] })}>{t("rule.addFact")}</Button>
        {level < DEEPEST ? <Button kind="plain" small onClick={() => onChange({ ...group, parts: [...group.parts, newGroup(group.match === "all" ? "any" : "all")] })}>{t("rule.addGroup")}</Button> : null}
      </div>
    </fieldset>
  );
}

function FactRow({ part, known, onChange, onRemove }: { part: DraftFact; known: { name: string; type: FactType }[]; onChange: (f: DraftFact) => void; onRemove: (() => void) | undefined }): ReactNode {
  const { t, code } = useI18n();
  const retype = (type: FactType): DraftFact => ({ ...newFact(part.fact, type), id: part.id });
  return (
    <div className="grid items-center gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.5fr)_auto]">
      <Input
        aria-label={t("rule.fact")} placeholder="withdrawal.amount" list="known-facts" dir="ltr" required pattern="[a-z][a-z0-9_]*(\.[a-z0-9_]+)*" maxLength={64} value={part.fact}
        onChange={(e) => {
          const type = known.find((k) => k.name === e.target.value)?.type;
          onChange({ ...(type && type !== part.type ? retype(type) : part), fact: e.target.value });
        }}
      />
      <Select aria-label={t("rule.type")} value={part.type} onChange={(e) => onChange(retype(e.target.value as FactType))}>
        {(["number", "string", "boolean"] as const).map((type) => <option key={type} value={type}>{t(`rule.type.${type}`)}</option>)}
      </Select>
      <Select aria-label={t("rule.op")} value={part.op} onChange={(e) => onChange({ ...part, op: e.target.value })}>
        {OPERATORS[part.type].map((op) => <option key={op} value={op}>{`${SIGN[op]} ${code("rule.op", op)}`}</option>)}
      </Select>
      {part.type === "boolean" ? (
        <Select aria-label={t("rule.value")} value={part.value} onChange={(e) => onChange({ ...part, value: e.target.value })}>
          <option value="true">{t("yes")}</option>
          <option value="false">{t("no")}</option>
        </Select>
      ) : <Input aria-label={t("rule.value")} dir="ltr" required maxLength={200} type={part.type === "number" && part.op !== "in" ? "number" : "text"} step="any" placeholder={part.op !== "in" ? undefined : part.type === "number" ? "1, 2" : "DE, FR"} value={part.value} onChange={(e) => onChange({ ...part, value: e.target.value })} />}
      {onRemove ? <Button kind="plain" small onClick={onRemove} aria-label={t("rule.removeFact", { fact: part.fact })}>{t("rule.remove")}</Button> : <span />}
    </div>
  );
}
