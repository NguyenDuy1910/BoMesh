"use client";

import { Button } from "@heroui/react";
import clsx from "clsx";
import { ChevronDown, ChevronRight, CircleAlert, RotateCcw, SlidersHorizontal, Square } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { toast } from "@/components/ui";
import { chatText } from "@/i18n/messages/chat";
import { flowText } from "@/i18n/messages/flow";
import { workText } from "@/i18n/messages/work";
import { errorMessage, resourceId, statusError } from "@/lib/api/client";
import { byMessage } from "@/lib/errors";
import { announce } from "@/lib/announce";
import { fmtDuration, plural } from "@/lib/format";
import { useLang, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { AttachmentCard, chipFileFromItem, useArtifactTemplates } from "@/modules/artifacts";
import { reportRequestOf, reportTypeTitle, templateOf } from "@/modules/chat/newChat";
import { StepRail, flowSteps, itemDoc, type FlowDoc } from "@/modules/flow";
import { useOperationRun } from "@/modules/operations";
import type { Item } from "@/modules/knowledge/api";

import { useStartWork, type WorkActions } from "../actions";
import { kindMeta, newWorkHref, practiceHref, reportHref } from "../kinds";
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

/** The request as the person's message: the setup (a quiz's or a report's from the request this device kept), the
 *  person's own words, the documents. */
function Request({ artifact: a, recipe, items }: { artifact: Artifact; recipe: Recipe | null; items: readonly Item[] }) {
  const w = useMessages(workText);
  const c = useMessages(chatText).report;
  const lang = useLang();
  const { id: ws } = useWorkspace();
  const report = isReportRecipe(recipe) ? reportRequestOf(recipe?.instructions) : null;
  const templates = useArtifactTemplates(report ? ws : "", "DRAFT");
  let setup: string[] = [kindMeta(a.kind).label];
  let focus: string | undefined;
  if (a.kind === "QUIZ" && recipe) {
    const s = practiceSetupOf(recipe);
    const count = askedQuestions(recipe);
    setup = [count ? plural(count, "question") : "", s.mix ? w.quiz.difficulties[s.mix] : "", s.format === "exam" ? w.run.mockExam(s.minutes ?? 15) : s.format ? w.quiz.formats.practice : ""].filter(Boolean);
    focus = s.focus;
  } else if (report) {
    setup = [reportTypeTitle(c, report.type, templateOf(templates.data ?? [], report.type), lang), report.layout ? c.sampleSummary : c.standardSummary];
    focus = report.text || undefined;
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
 *  again (the same request) and Change setup (back to where it was set up). */
export function FailedRun({ artifact: a, isOwner, actions }: { artifact: Artifact; isOwner: boolean; actions: WorkActions }) {
  const t = useMessages(workText).failed;
  const router = useRouter();
  const startWork = useStartWork();
  const { recipe, run, items } = useRun(a);
  const [busy, setBusy] = useState(false);
  const error = run.operation?.error;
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
  /* Back to where it was set up, with what was chosen there: a quiz in Practice, a report in Report (New chat), the rest in Work. */
  const changeSetup = () => {
    const r = recipeOf(a);
    const report = isReportRecipe(r) ? reportRequestOf(r.instructions) : null;
    if (a.kind === "QUIZ") router.push(practiceHref(r.sources, practiceSetupOf(r)));
    else if (report) router.push(reportHref(r.sources, { type: report.type, topic: report.text, draft: report.draft, layout: report.layout }));
    else router.push(newWorkHref({ workflow: r.workflow, space: r.space, docs: r.sources, title: r.title }));
  };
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
          <Button size="sm" variant="secondary" onPress={changeSetup}>
            <SlidersHorizontal className="i" aria-hidden />
            {t.changeSetup}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
