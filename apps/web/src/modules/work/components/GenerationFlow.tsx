"use client";

import { Button } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ChevronDown, ChevronRight, CircleAlert, FileText, Pencil, RotateCcw, Search, ShieldCheck, SlidersHorizontal, Square, Table, Check, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { FileIcon, LinkButton, toast } from "@/components/ui";
import { workText, type WorkText } from "@/i18n/messages/work";
import { errorMessage, resourceId, statusError } from "@/lib/api/client";
import { announce } from "@/lib/announce";
import { fmtDuration, plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { AttachmentChip, artifactKeys, cancelOperation, chipFileFromItem } from "@/modules/artifacts";
import type { Item } from "@/modules/knowledge/api";

import { useStartWork, type WorkActions } from "../actions";
import { kindMeta, newWorkHref, practiceHref } from "../kinds";
import { loadRecipe, practiceSetupOf, recipeOf, type Artifact, type Recipe } from "../model";
import { useArtifactText, useDocs, useOperation, workKeys } from "../queries";
import { parseQuiz } from "../quiz";
import { askedQuestions, runStage, runStages, type RunStage, type RunStageKey } from "../run";

/*
 * A run of the assistant on a piece of work, as a chat turn (preview `genState`, `doneState`, `failState`): the request
 * as the person's message, then what the assistant does on the chat's rail — the stages done so far, quiet, and the one
 * running now, live, with a count when the operation's `progressPercent` band gives one (run.ts). No card, no
 * progress bar. Stage changes are announced, counts never.
 */

const STAGE_ICON: Record<RunStageKey, LucideIcon> = { read: FileText, search: Search, write: Pencil, check: ShieldCheck, cells: Table, summary: Pencil, save: Check };

type RunText = WorkText["run"];

/** A stage's words: live ("Reading documents") or done ("Read 3 documents"); the live count is shown apart. */
function stageLabel(t: RunText, kind: string | undefined, key: RunStageKey, live: boolean, docs: number): string {
  const noun = kindMeta(kind).noun;
  switch (key) {
    case "read":
      return live ? t.reading : t.read(docs);
    case "search":
      return live ? t.searching(docs) : t.searched(docs);
    case "write":
      if (kind === "QUIZ") return live ? t.writingQuestions : t.wroteQuestions;
      return live ? t.writing({ noun }) : t.wrote({ noun });
    case "check":
      return live ? t.checking : t.checked;
    case "cells":
      return live ? t.filling : t.filled;
    case "summary":
      return live ? t.summarizing : t.summarized;
    case "save":
      return live ? t.saving : t.saved;
  }
}

/** What the run knows about itself: the request this device kept, its operation, the documents it reads. */
function useRun(a: Artifact) {
  const recipe = a.name ? loadRecipe(a.name) : null;
  const op = useOperation(recipe?.operation);
  const docs = useDocs(a.sourceItems ?? []);
  const items = (a.sourceItems ?? []).flatMap((name) => docs.byName.get(name) ?? []);
  const meta = (op.data?.metadata ?? {}) as { progressPercent?: number; createTime?: string };
  return { recipe, op, items, sources: a.sourceItems?.length ?? 0, percent: meta.progressPercent, started: meta.createTime ?? a.createTime };
}

/** The request as the person's message: the setup (a quiz's from the request this device kept), the focus, the documents. */
function Request({ artifact: a, recipe, items }: { artifact: Artifact; recipe: Recipe | null; items: readonly Item[] }) {
  const w = useMessages(workText);
  let setup: string[] = [kindMeta(a.kind).label];
  let focus: string | undefined;
  if (a.kind === "QUIZ" && recipe) {
    const s = practiceSetupOf(recipe);
    const count = askedQuestions(recipe);
    setup = [count ? plural(count, "question") : "", s.mix ? w.quiz.difficulties[s.mix] : "", s.format === "exam" ? w.run.mockExam(s.minutes ?? 15) : s.format ? w.quiz.formats.practice : ""].filter(Boolean);
    focus = s.focus;
  }
  return (
    <div className="chat-msg chat-msg--user">
      <div className="chat-user">
        {items.length ? (
          <div className="chat-user__files">
            {items.map((item) => (
              <AttachmentChip key={item.name} file={chipFileFromItem(item)} />
            ))}
          </div>
        ) : null}
        <div className="chat-bubble">
          {setup.join(" · ")}
          {focus ? `\n${focus}` : null}
        </div>
      </div>
    </div>
  );
}

/** A done stage on the rail; the reading one opens to its documents. */
function DoneRow({ kind, stage, docs, items }: { kind: string | undefined; stage: RunStageKey; docs: number; items: readonly Item[] }) {
  const t = useMessages(workText).run;
  const [open, setOpen] = useState(false);
  const Icon = STAGE_ICON[stage];
  const label = stageLabel(t, kind, stage, false, docs);
  const lists = (stage === "read" || stage === "search") && items.length > 0;
  return (
    <div className="chat-flow__item is-work chat-step">
      <Icon className="i i-sm" aria-hidden />
      <div className="grow">
        {lists ? (
          <button type="button" className="work-run__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span>{label}</span>
            {open ? <ChevronDown className="i i-sm" aria-hidden /> : <ChevronRight className="i i-sm" aria-hidden />}
          </button>
        ) : (
          <span>{label}</span>
        )}
        {lists && open ? (
          <div className="chat-docs work-run__docs" role="list" aria-label={t.documents}>
            {items.map((item) => (
              <a key={item.name} role="listitem" className="chat-doc" href={`/doc/${resourceId(item.name)}`}>
                <FileIcon size="sm" mime={item.document?.mimeType} name={item.document?.fileName ?? item.displayName} />
                <span className="chat-doc__head">
                  <span className="chat-doc__title truncate" translate="no">
                    {item.displayName}
                  </span>
                  <span className="chat-doc__meta truncate" translate="no">
                    {item.ancestors?.[0]?.displayName}
                  </span>
                </span>
              </a>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Seconds since `since`, a second at a time. */
function useElapsed(since: string | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const start = since ? Date.parse(since) : NaN;
  return Number.isFinite(start) ? Math.max(0, now - start) : null;
}

/** While it's made: the request, the stages done so far, the live one, then time so far · you can leave · Stop. */
export function GeneratingRun({ artifact: a, isOwner }: { artifact: Artifact; isOwner: boolean }) {
  const t = useMessages(workText).run;
  const { id } = useWorkspace();
  const client = useQueryClient();
  const { recipe, op, items, sources, percent, started } = useRun(a);
  const cells = a.evidenceReview?.cells;
  const stage: RunStage | null = runStage(a.kind, percent, {
    sources,
    questions: askedQuestions(recipe),
    cells: cells?.length ? { done: cells.filter((c) => c.state !== "GENERATING").length, total: cells.length } : undefined,
  });
  const order = runStages(a.kind);
  const elapsed = useElapsed(started);
  const [stopping, setStopping] = useState(false);
  const label = stage ? stageLabel(t, a.kind, stage.key, true, sources) : t.making({ noun: kindMeta(a.kind).noun });

  // Say each stage once as it starts (never the counts, never the first one: the page says it).
  const said = useRef(stage?.key);
  useEffect(() => {
    if (!stage || said.current === stage.key) return;
    said.current = stage.key;
    announce(label);
  }, [stage, label]);

  const stop = async () => {
    if (!recipe?.operation) return;
    setStopping(true);
    try {
      await cancelOperation(recipe.operation);
      await Promise.all([
        client.invalidateQueries({ queryKey: workKeys.operation(id, recipe.operation) }),
        client.invalidateQueries({ queryKey: artifactKeys.one(id, resourceId(a.name)) }),
      ]);
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
      setStopping(false);
    }
  };

  return (
    <section className="work-run" aria-label={label}>
      <Request artifact={a} recipe={recipe} items={items} />
      <div className="chat-flow">
        {stage ? order.slice(0, order.indexOf(stage.key)).map((key) => <DoneRow key={key} kind={a.kind} stage={key} docs={sources} items={items} />) : null}
        <div key={stage?.key ?? "making"} className="chat-flow__item is-work chat-step is-live is-fresh">
          <span className="chat-think" aria-hidden>
            <i />
            <i />
          </span>
          <span className="chat-steps__label truncate">{label}</span>
          {stage?.of ? (
            <span className="chat-steps__q num" translate="no">
              · {stage.n}/{stage.of}
            </span>
          ) : null}
        </div>
      </div>
      <p className="work-run__foot">
        {elapsed !== null ? (
          <>
            <span className="work-run__time">{fmtDuration(elapsed)}</span> <span aria-hidden>·</span>{" "}
          </>
        ) : null}
        <span>{t.leave}</span>{" "}
        {isOwner && recipe?.operation && !op.data?.done ? (
          <LinkButton size="sm" onPress={() => void stop()}>
            {stopping ? `${t.stop}…` : t.stop}
          </LinkButton>
        ) : null}
      </p>
    </section>
  );
}

/** Just made on this page: the request, the run folded into one line (it opens to its stages), then the result. A
 *  quiz says how many questions it holds (its text is the one the quiz view reads). */
export function FinishedRun({ artifact: a, took }: { artifact: Artifact; took: number }) {
  const t = useMessages(workText).run;
  const { recipe, items, sources } = useRun(a);
  const text = useArtifactText(a.kind === "QUIZ" ? a : undefined);
  const [open, setOpen] = useState(false);
  const questions = a.kind === "QUIZ" ? parseQuiz(text.data ?? "")?.length : undefined;
  // Until the quiz's text is read the line says what was done without the count, in the same place (nothing moves).
  const known = a.kind !== "QUIZ" || questions !== undefined;
  const line = a.kind !== "QUIZ" ? t.made({ noun: kindMeta(a.kind).noun }, sources) : questions !== undefined ? t.madeQuestions(questions, sources) : t.wroteQuestions;
  useEffect(() => {
    if (known) announce(line);
  }, [known, line]);
  return (
    <section className="work-run" aria-label={line}>
      <Request artifact={a} recipe={recipe} items={items} />
      <div className="chat-flow">
        <div className="chat-flow__item chat-steps">
          <button type="button" className="chat-steps__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown className="i i-sm" aria-hidden /> : <ChevronRight className="i i-sm" aria-hidden />}
            <span className="truncate">
              {line} · <span className="num">{fmtDuration(took)}</span>
            </span>
          </button>
        </div>
        {open ? runStages(a.kind).map((key) => <DoneRow key={key} kind={a.kind} stage={key} docs={sources} items={items} />) : null}
      </div>
    </section>
  );
}

/** Not made: the request, then the assistant's line says why — stopped, or the reason from the operation — with Try
 *  again (the same request) and Change setup (back to where it was set up). */
export function FailedRun({ artifact: a, isOwner, actions }: { artifact: Artifact; isOwner: boolean; actions: WorkActions }) {
  const t = useMessages(workText).failed;
  const router = useRouter();
  const startWork = useStartWork();
  const { recipe, op, items } = useRun(a);
  const [busy, setBusy] = useState(false);
  const error = op.data?.error;
  const stopped = error?.code === 1;
  const retry = async () => {
    setBusy(true);
    try {
      await startWork({ ...recipeOf(a), operation: undefined }, { replace: true });
      await actions.discard();
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  const changeSetup = () => {
    const r = recipeOf(a);
    router.push(a.kind === "QUIZ" ? practiceHref(r.sources, practiceSetupOf(r)) : newWorkHref({ workflow: r.workflow, space: r.space, docs: r.sources, title: r.title }));
  };
  return (
    <section className="work-run" aria-label={stopped ? t.stopped : t.title}>
      <Request artifact={a} recipe={recipe} items={items} />
      <div className="chat-flow">
        <div className={clsx("chat-flow__item is-work chat-step", !stopped && "is-bad")} role={stopped ? "status" : "alert"}>
          {stopped ? <Square className="i i-sm" aria-hidden /> : <CircleAlert className="i i-sm" aria-hidden />}
          <div className="grow">
            <span className="medium">{stopped ? t.stopped : t.title}</span>
            {/* A precondition (e.g. no readable text) says what to fix, through the error catalog; any other failure reads
                as the plain "try again" line, never the server's English message. */}
            {stopped ? null : <p className="work-run__why">{error?.code === 9 ? errorMessage(statusError(error)) : t.text}</p>}
          </div>
        </div>
      </div>
      {isOwner ? (
        <div className="work-run__acts">
          <Button size="sm" variant="primary" onPress={() => void retry()} isPending={busy}>
            <RotateCcw className="i" aria-hidden />
            {t.retry}
          </Button>
          <Button size="sm" variant="secondary" onPress={changeSetup}>
            <SlidersHorizontal className="i" aria-hidden />
            {t.changeSetup}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
