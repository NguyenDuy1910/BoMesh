"use client";

import { Button } from "@heroui/react";
import clsx from "clsx";
import { ChevronDown, ChevronRight, CircleAlert, MessageSquare, RotateCcw, SlidersHorizontal, Square } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { toast } from "@/components/ui";
import { flowText } from "@/i18n/messages/flow";
import { workText } from "@/i18n/messages/work";
import { errorMessage, resourceId, statusError } from "@/lib/api/client";
import { byMessage } from "@/lib/errors";
import { announce } from "@/lib/announce";
import { fmtDuration, plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { AttachmentCard, chipFileFromItem } from "@/modules/artifacts";
import { useModeHref } from "@/modules/chat/queries";
import { StepRail, flowSteps, itemDoc, type FlowDoc } from "@/modules/flow";
import { useOperationRun } from "@/modules/operations";
import type { Item } from "@/modules/knowledge/api";

import { useStartWork, type WorkActions } from "../actions";
import { kindMeta } from "../kinds";
import { askedQuestions, isReportRecipe, loadRecipe, practiceSetupOf, recipeOf, type Artifact, type Recipe } from "../model";
import { useArtifactText, useDocs, useRunOperation } from "../queries";
import { parseQuiz } from "../quiz";
import { MathText } from "./MathText";

/*
 * A run of the assistant on a piece of work, as a chat turn (preview `genState`, `doneState`, `failState`): the request
 * as the person's message, then what the assistant does on the chat's rail — its steps as the server streams them
 * (WatchOperation: each document read, the search, the questions written and checked, the save), the done ones quiet
 * and the running one live. No card, no progress bar. Each step is said once as it starts.
 */

/** What the run knows about itself: the request this device kept, its operation (looked up when the run was started
 *  elsewhere) and that operation's steps, the documents it read (the sources, and what a search adopted). */
function useRun(a: Artifact) {
  const recipe = a.name ? loadRecipe(a.name) : null;
  const operation = useRunOperation(a, recipe?.operation);
  const run = useOperationRun(operation);
  const f = useMessages(flowText);
  const read = run.steps.flatMap((s) => s.items ?? []);
  const names = [...new Set([...(a.sourceItems ?? []), ...read])];
  const docs = useDocs(names);
  const items = (a.sourceItems ?? []).flatMap((name) => docs.byName.get(name) ?? []);
  const steps = flowSteps(f, run.steps, (item) => {
    const found = docs.byName.get(item);
    return found ? itemDoc(found) : undefined;
  });
  const createTime = run.operation?.metadata && "createTime" in run.operation.metadata ? run.operation.metadata.createTime : undefined;
  return { recipe, operation, run, steps, items, report: isReportRecipe(recipe), started: typeof createTime === "string" ? createTime : a.createTime };
}

/** Opens a document the run read, on its own page. */
function useOpenDoc() {
  const router = useRouter();
  return (doc: FlowDoc) => router.push(`/doc/${resourceId(doc.item)}`);
}

/** The request as the person's message: a quiz's setup from the request this device kept (a quiz asked for before
 *  quizzes were made in conversations), else the kind; the person's own words; the documents. */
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
              <AttachmentCard key={item.name} file={chipFileFromItem(item)} />
            ))}
          </div>
        ) : null}
        <div className="chat-bubble">
          {setup.join(" · ")}
          {focus ? (
            <>
              {"\n"}
              <MathText text={focus} />
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** While it's made: the request, then the steps so far (the live one with the dots; "Making the quiz" until the first
 *  arrives, or while the stream is unavailable). Nothing else: the run keeps going if the person leaves. */
export function GeneratingRun({ artifact: a }: { artifact: Artifact }) {
  const t = useMessages(workText).run;
  const { recipe, steps, items, report } = useRun(a);
  const openDoc = useOpenDoc();
  const idle = t.making({ noun: report ? t.reportNoun : kindMeta(a.kind).noun });
  const label = [...steps].reverse().find((s) => s.live)?.label ?? idle;

  return (
    <section className="work-run" aria-label={label}>
      <Request artifact={a} recipe={recipe} items={items} />
      <StepRail steps={steps} idle={idle} onOpenDoc={openDoc} />
    </section>
  );
}

/** Just made on this page: the request, the run folded into one line (it opens to the steps this device watched),
 *  then the result. A quiz says how many questions it holds (its text is the one the quiz view reads). */
export function FinishedRun({ artifact: a, took }: { artifact: Artifact; took: number }) {
  const t = useMessages(workText).run;
  const { recipe, items, steps, report } = useRun(a);
  const openDoc = useOpenDoc();
  const text = useArtifactText(a.kind === "QUIZ" ? a : undefined);
  const [open, setOpen] = useState(false);
  const sources = a.sourceItems?.length ?? 0;
  const questions = a.kind === "QUIZ" ? parseQuiz(text.data ?? "")?.length : undefined;
  // Until the quiz's text is read the line says what was done without the count, in the same place (nothing moves).
  const known = a.kind !== "QUIZ" || questions !== undefined;
  const line = a.kind !== "QUIZ" ? t.made({ noun: report ? t.reportNoun : kindMeta(a.kind).noun }, sources) : questions !== undefined ? t.madeQuestions(questions, sources) : t.wroteQuestions;
  useEffect(() => {
    if (known) announce(line);
  }, [known, line]);
  const duration = (
    <>
      {line} · <span className="num">{fmtDuration(took)}</span>
    </>
  );
  return (
    <section className="work-run" aria-label={line}>
      <Request artifact={a} recipe={recipe} items={items} />
      <div className="chat-flow">
        <div className="chat-flow__item chat-steps">
          {steps.length ? (
            <button type="button" className="chat-steps__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? <ChevronDown className="i i-sm" aria-hidden /> : <ChevronRight className="i i-sm" aria-hidden />}
              <span className="truncate">{duration}</span>
            </button>
          ) : (
            <span className="chat-steps__toggle">{duration}</span>
          )}
        </div>
        {open ? <StepRail steps={steps} onOpenDoc={openDoc} /> : null}
      </div>
    </section>
  );
}

/** Not made: the request, then the assistant's line says why — stopped, or the reason from the operation — with Try
 *  again (the same request) and the way back: the conversation it was asked for in, else (older work) New chat in the
 *  mode that makes its kind, with its documents, space and focus. */
export function FailedRun({ artifact: a, isOwner, actions }: { artifact: Artifact; isOwner: boolean; actions: WorkActions }) {
  const t = useMessages(workText).failed;
  const router = useRouter();
  const modeHref = useModeHref();
  const generate = useStartWork();
  const { recipe, run, items } = useRun(a);
  const [busy, setBusy] = useState(false);
  const error = run.operation?.error;
  const stopped = error?.code === 1;
  const retry = async () => {
    setBusy(true);
    try {
      await generate({ ...recipeOf(a), operation: undefined }, { replace: true });
      await actions.discard();
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  /* Back to where it is asked for: the conversation it was made in (owner-private, as the work's owner is), else New
     chat in the mode that makes its kind. Kinds no mode makes: Try again only. */
  const r = recipeOf(a);
  const conversation = a.conversation ? `/chat/${resourceId(a.conversation)}` : null;
  const setupHref = conversation ?? modeHref(a.kind ?? "", { docs: r.sources, space: a.kind === "QUIZ" ? (r.space ?? a.space) : null, q: a.kind === "QUIZ" ? practiceSetupOf(r).focus : undefined });
  return (
    <section className="work-run" aria-label={stopped ? t.stopped : t.title}>
      <Request artifact={a} recipe={recipe} items={items} />
      <div className="chat-flow">
        <div className={clsx("chat-flow__item is-work chat-step", !stopped && "is-bad")} role={stopped ? "status" : "alert"}>
          {stopped ? <Square className="i i-sm" aria-hidden /> : <CircleAlert className="i i-sm" aria-hidden />}
          <div className="grow">
            <span className="medium">{stopped ? t.stopped : t.title}</span>
            {/* A precondition or a refused request (no readable text, a scan that cannot be read now) says what to
                fix, through the error catalog; any other failure reads as the plain "try again" line, never the
                server's English message. */}
            {stopped ? null : <p className="work-run__why">{error?.code === 9 ? errorMessage(statusError(error)) : ((error?.message && byMessage(error.message)?.message) ?? t.text)}</p>}
          </div>
        </div>
      </div>
      {isOwner ? (
        <div className="work-run__acts">
          <Button size="sm" variant="primary" onPress={() => void retry()} isPending={busy}>
            <RotateCcw className="i" aria-hidden />
            {t.retry}
          </Button>
          {setupHref ? (
            <Button size="sm" variant="secondary" onPress={() => router.push(setupHref)}>
              {conversation ? <MessageSquare className="i" aria-hidden /> : <SlidersHorizontal className="i" aria-hidden />}
              {conversation ? t.backToConversation : t.changeSetup}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
