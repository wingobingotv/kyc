"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, DataTable, Field, Input, Notice } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { Recording, RecordingPart, SpokenLine, TimelineEntry } from "@/types";
import { Code, Failure, Status, useLoad } from "./load";
import { clock, follow, timeLine, type Media } from "./playback";

/** Something at a moment of the call: a sentence, or what happened on the screen. */
interface Moment { key: string; at: number; who: string; text: string; said: boolean; sure: number | null }
/** A sentence the speech service was less sure of than this is marked, so that nobody relies on it unheard. */
const UNSURE = 0.6;
const TICK = 100;

export function Recordings({ caseId, timeline, describe }: { caseId: string; timeline: TimelineEntry[]; describe: (entry: TimelineEntry) => string }): ReactNode {
  const { t, code, date } = useI18n();
  const api = useApi();
  const { data, failure: notLoaded, reload } = useLoad<Recording[]>(`/verification-cases/${caseId}/recordings`);
  const { busy, failure, run } = useAction();
  const [reason, setReason] = useState(() => t("files.reason.default"));
  const [open, setOpen] = useState<{ recording: Recording; lines: SpokenLine[] } | null>(null);

  if (!data) return notLoaded ? <Failure failure={notLoaded} retry={reload} /> : <p role="status" className="text-soft">{t("loading")}</p>;
  if (data.length === 0) return <p className="text-soft">{t("recordings.empty")}</p>;
  const play = (recording: Recording): void => run(async () => {
    setOpen(null);
    await api.post(`/recordings/${recording.id}/access`, { reason: reason.trim() });
    setOpen({ recording, lines: (await api.get<{ lines: SpokenLine[] }>(`/recordings/${recording.id}/transcript`)).lines });
  });
  const playable = (r: Recording): boolean => r.status !== "DELETED" && (r.lines > 0 || r.parts.some((p) => p.status === "COMPLETED"));
  return (
    <div className="grid gap-4 *:min-w-0">
      <Field label={t("recordings.reason")} hint={t("files.reason.hint")}>{(p) => <Input {...p} value={reason} minLength={5} maxLength={200} onChange={(e) => setReason(e.target.value)} />}</Field>
      <Failure failure={failure} />
      <DataTable
        caption={t("recordings")} rows={data} rowKey={(r) => r.id} empty={t("recordings.empty")}
        columns={[
          { key: "at", header: t("recordings.call"), nowrap: true, cell: (r) => date(r.started_at, true) },
          { key: "status", header: t("status"), nowrap: true, cell: (r) => <Status value={r.status}>{code("recording", r.status)}</Status> },
          { key: "mode", header: t("recordings.content"), cell: (r) => `${code("recordingMode", r.mode)}${r.transcript ? ` · ${t("recordings.transcript")}` : ""}` },
          { key: "until", header: t("recordings.until"), nowrap: true, cell: (r) => (r.delete_after ? date(r.delete_after) : t("recordings.untilEnd")) },
          { key: "open", header: t("actions"), headerHidden: true, align: "end", nowrap: true, cell: (r) => (playable(r) ? <Button kind="plain" small disabled={busy || reason.trim().length < 5} aria-label={t("recordings.openThis", { date: date(r.started_at, true) })} onClick={() => play(r)}>{t("files.open")}</Button> : null) },
        ]}
      />
      {open ? <Player key={open.recording.id} recording={open.recording} lines={open.lines} timeline={timeline} describe={describe} onLost={() => setOpen(null)} /> : null}
    </div>
  );
}

function Player({ recording, lines, timeline, describe, onLost }: { recording: Recording; lines: SpokenLine[]; timeline: TimelineEntry[]; describe: (entry: TimelineEntry) => string; onLost: () => void }): ReactNode {
  const { t, code, number } = useI18n();
  const api = useApi();
  const line = useMemo(() => timeLine(recording.parts), [recording]);
  const media = useRef(new Map<string, Media>());
  const now = useRef(0);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [broken, setBroken] = useState(false);

  const moments = useMemo<Moment[]>(() => {
    const origin = line.tracks.length ? line.origin : Date.parse(recording.started_at);
    const end = recording.ended_at ? Date.parse(recording.ended_at) : Infinity;
    const during = timeline.filter((e) => Date.parse(e.at) >= Date.parse(recording.started_at) && Date.parse(e.at) <= end && !e.type.startsWith("call."));
    return [
      ...lines.map((l) => ({ key: l.id, at: Date.parse(l.started_at) - origin, who: t(l.speaker === "user" ? "recordings.user" : "recordings.officer"), text: l.text, said: true, sure: l.confidence })),
      ...during.map((e, i) => ({ key: `e${i}`, at: Date.parse(e.at) - origin, who: "", text: describe(e), said: false, sure: null })),
    ].sort((a, b) => a.at - b.at);
  }, [describe, line, lines, recording, t, timeline]);
  const current = moments.findLast((m) => m.said && m.at <= at)?.key;

  const move = useCallback((passed: number, on: boolean) => {
    now.current = follow(line.tracks, media.current, now.current, passed, on);
    if (now.current >= line.length) {
      now.current = line.length;
      setPlaying(false);
    }
    setAt(now.current);
  }, [line]);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const passed = performance.now() - last;
      last += passed;
      move(passed, true);
    }, TICK);
    // Pressing pause, and leaving the page, both stop every file.
    const elements = media.current;
    return () => {
      clearInterval(timer);
      for (const element of elements.values()) element.pause();
    };
  }, [move, playing]);
  const seek = (to: number): void => {
    now.current = Math.min(Math.max(0, to), line.length);
    // The clock is the sound of the call, so it is moved first and asked afterwards.
    for (const { part, from } of line.tracks) {
      const element = media.current.get(part.id);
      if (element) element.currentTime = Math.max(0, now.current - from) / 1000;
    }
    move(0, playing);
  };
  const toggle = (): void => {
    if (!playing) {
      if (now.current >= line.length) now.current = 0;
      // Safari lets a file play later only when it was started by a click. The ones that are not due are stopped again at once.
      for (const element of media.current.values()) void element.play().catch(() => undefined);
      move(0, true);
    }
    setPlaying(!playing);
  };

  const keep = (part: RecordingPart) => (element: HTMLMediaElement | null): void => {
    if (element) media.current.set(part.id, element);
    else media.current.delete(part.id);
  };
  const file = (part: RecordingPart): { src: string; ref: (element: HTMLMediaElement | null) => void; onError: () => void; preload: "auto" } => ({ src: api.url(`/recordings/${recording.id}/parts/${part.id}`), ref: keep(part), onError: () => { setPlaying(false); setBroken(true); }, preload: "auto" });
  const seen = line.tracks.find((track) => track.part.kind === "FACE" && at >= track.from && at < track.to);
  const video = recording.mode === "video";
  const missing = recording.parts.filter((p) => p.status !== "COMPLETED");
  return (
    <section aria-label={t("recordings.player")} className="grid gap-4 rounded-xl border border-line bg-raise p-4 *:min-w-0">
      {broken ? <Notice tone="bad"><p>{t("recordings.broken")}</p><Button kind="plain" small className="mt-3" onClick={onLost}>{t("close")}</Button></Notice> : null}
      {missing.length ? <Notice tone="warn">{t("recordings.gap")} {[...new Set(missing.map((p) => (p.error ? code("recordingError", p.error) : code("recording", p.status))))].join(" · ")}</Notice> : null}
      {line.tracks.map(({ part }) => (video && part.kind === "FACE"
        ? <video key={part.id} {...file(part)} playsInline aria-label={t("recordings.face")} className={part === seen?.part ? "mx-auto max-h-[45dvh] rounded-xl bg-black" : "hidden"} />
        : <audio key={part.id} {...file(part)} />))}
      {line.length ? (
        <div dir="ltr" className="flex items-center gap-3">
          <Button small onClick={toggle}>{t(playing ? "recordings.pause" : "recordings.play")}</Button>
          <input type="range" min={0} max={line.length} step={1000} value={at} onChange={(e) => seek(Number(e.target.value))} aria-label={t("recordings.position")} aria-valuetext={clock(at)} className="min-w-0 flex-1 accent-[var(--main)]" />
          <Code>{clock(at)} / {clock(line.length)}</Code>
        </div>
      ) : null}
      {moments.length ? (
        <ol aria-label={t("recordings.transcript")} className="grid max-h-96 gap-1 overflow-y-auto">
          {moments.map((m) => (
            <li key={m.key} id={m.said ? m.key : undefined} tabIndex={m.said ? -1 : undefined} className="rounded-lg focus:outline-2 focus:outline-main">
              <button type="button" disabled={!line.length} aria-current={m.key === current || undefined} onClick={() => seek(m.at)} className={`grid w-full grid-cols-[auto_1fr] items-baseline gap-3 rounded-lg px-3 py-2 text-start enabled:cursor-pointer enabled:hover:bg-card ${m.key === current ? "bg-card ring-1 ring-main" : ""}`}>
                <Code>{clock(m.at)}</Code>
                {m.said
                  ? <span><strong>{m.who}: </strong><bdi>{m.text}</bdi>{m.sure !== null && m.sure < UNSURE ? <span className="text-sm text-warn"> ({t("recordings.unsure")})</span> : null}</span>
                  : <span className="text-sm text-soft">{m.text}</span>}
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      {recording.lines ? <p className="text-sm text-soft">{t("recordings.note")}</p> : null}
      <DataTable
        caption={t("recordings.files")} rows={recording.parts} rowKey={(p) => p.id} empty="–"
        columns={[
          { key: "kind", header: t("recordings.files"), nowrap: true, cell: (p) => code("recordingPart", p.kind) },
          { key: "status", header: t("status"), nowrap: true, cell: (p) => <Status value={p.status}>{code("recording", p.status)}</Status> },
          { key: "length", header: t("recordings.length"), align: "end", nowrap: true, cell: (p) => (p.duration_ms ? <Code>{clock(p.duration_ms)}</Code> : "–") },
          { key: "size", header: "MB", align: "end", nowrap: true, cell: (p) => (p.size_bytes ? number(Math.ceil(p.size_bytes / 100_000) / 10) : "–") },
          { key: "hash", header: "SHA-256", nowrap: true, cell: (p) => (p.sha256 ? <span title={p.sha256}><Code>{p.sha256.slice(0, 16)}…</Code></span> : "–") },
        ]}
      />
    </section>
  );
}
