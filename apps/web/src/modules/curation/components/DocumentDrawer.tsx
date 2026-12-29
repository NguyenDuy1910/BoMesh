"use client";

import { Button } from "@heroui/react";
import NextLink from "next/link";
import type { ReactNode } from "react";

import { Callout, Disclosure, EmptyState, FileIcon, ItemIcon, KeyValue, type Tone } from "@/components/ui";
import {
  AlertCircleIcon,
  ArchiveIcon,
  CheckCircleIcon,
  CheckIcon,
  CircleDashedIcon,
  ClockIcon,
  EyeOffIcon,
  FileBlankIcon,
  HistoryIcon,
  type IconComponent,
  LoaderIcon,
  MinusIcon,
  PencilIcon,
  RefreshIcon,
  UploadIcon,
  XCircleIcon,
} from "@/components/ui/icons";
import { curationText } from "@/i18n/messages/curation";
import { resourceId } from "@/lib/api/client";
import { fmtDateTime, fmtSize, plural, rel } from "@/lib/format";
import { serverText, useMessages } from "@/lib/i18n";
import { ConceptsByScheme, DocumentFacts } from "@/modules/knowledge/components/ConceptsByScheme";
import { LifecycleChip } from "@/modules/knowledge/components/LifecycleChip";
import { ResourceDetails } from "@/modules/knowledge/components/ResourceDetails";
import { DOC_TYPES } from "@/modules/knowledge/model";
import { useKnowledgeModel, useMemberNames, useSource } from "@/modules/knowledge/queries";
import { acceptedConcepts, conceptLabel, docAssignments } from "@/modules/knowledge/taxonomy";

import { useCollectionLabels } from "../collectionLabels";
import { changedAtSource, inSearch, isCandidate } from "../lifecycle";
import { isLocked, opsFor, processOp, versionOf, type DocOp, type DocRow } from "../model";
import { procStepAt, procSteps, PROC_STEPS } from "../processingSteps";
import { useActiveTasks, useCollectionAudience, useRunTask } from "../queries";
import { TaskSteps } from "./ProcessingSteps";
import { CurationDrawer } from "./CurationDrawer";
import { ActionsMenu } from "./shared";
import { OP_META, useDocOps } from "./useDocOps";
import { AssessmentBody } from "./Assessment";

const EVENTS = {
  SUBMITTED: [UploadIcon, undefined],
  RESUBMITTED: [UploadIcon, undefined],
  CHANGES_REQUESTED: [PencilIcon, "warning"],
  REJECTED: [XCircleIcon, "danger"],
  APPROVED: [CheckCircleIcon, "success"],
  WITHDRAWN: [ArchiveIcon, undefined],
} as const satisfies Readonly<Record<string, readonly [IconComponent, Tone | undefined]>>;
type EventKind = keyof typeof EVENTS;
const isEventKind = (kind: string): kind is EventKind => kind in EVENTS;

/**
 * One document (preview `DR['cur-doc']`): the lifecycle chip and its one note, its progress (Received → Processed →
 * Reviewed → Published → Searchable: a submission is processed before review; otherwise publication and processing are
 * independent, Searchable needs both; while its run task is in flight, Processed shows its five steps), History,
 * Details; the state's fix in the footer.
 */
export function DocumentDrawer({ row, onClose, contributorName }: { row: DocRow | null; onClose: () => void; contributorName: string }) {
  const ops = useDocOps();
  // A submission's target is often a folder: name it by its path.
  const labels = useCollectionLabels([row?.base]);
  if (!row) {
    return (
      <CurationDrawer isOpen={false} onClose={onClose} title="">
        {null}
      </CurationDrawer>
    );
  }
  const { main } = opsFor(row);
  const where = labels.get(row.base) || row.baseName;
  const meta = OP_META[main];
  const MainIcon = meta.icon;
  return (
    <CurationDrawer
      isOpen
      onClose={onClose}
      size="lg"
      lead={<FileIcon name={row.fileName} mime={row.mime} size="lg" />}
      title={<span translate="no">{row.title}</span>}
      description={<span translate="no">{where}</span>}
      headActions={<ActionsMenu actions={ops.menu(row, "drawer", onClose)} />}
      footer={
        <Button variant="primary" onPress={() => ops.run(main, row, onClose)}>
          <MainIcon className="i" aria-hidden />
          {meta.label}
        </Button>
      }
    >
      <DrawerBody row={row} where={where} contributorName={contributorName} onRun={(op) => ops.run(op, row, onClose)} />
    </CurationDrawer>
  );
}

interface Step {
  label: string;
  state: "done" | "current" | "issue" | "skipped" | "todo";
  busy?: boolean;
  text: string;
  at?: string;
  action?: ReactNode;
}

const STEP_ICON: Readonly<Record<Step["state"], [IconComponent, string]>> = {
  done: [CheckIcon, "success"],
  current: [ClockIcon, "accent"],
  issue: [AlertCircleIcon, "warning"],
  skipped: [MinusIcon, ""],
  todo: [CircleDashedIcon, ""],
};

function DrawerBody({ row, where, contributorName, onRun }: { row: DocRow; where: string; contributorName: string; onRun: (op: DocOp) => void }) {
  const m = useMessages();
  const t = useMessages(curationText);
  const d = t.drawer;
  const { toResource, taxonomy } = useKnowledgeModel();
  const c = row.contribution;
  const events = (c?.events ?? []).filter((e) => e.kind !== "ANALYZED");
  const memberNames = useMemberNames([...events.map((e) => e.actor), c?.decision?.reviewer, row.item?.creator]);
  const source = useSource(row.source);
  const audience = useCollectionAudience(row.base);
  // Its run task: from the runs in flight, else (a failure) from its latest run.
  const live = useActiveTasks([row.id])?.get(row.id);
  const lastFailed = useRunTask(row.item?.document?.lastIngestionRun, row.id, { enabled: row.processing === "failed" && !live });
  const k = row.lifecycle;
  const ev = (kind: string) => [...events].reverse().find((e) => e.kind === kind);
  const byName = (e: { actor?: string } | undefined) => (e?.actor && memberNames.get(e.actor)) || "";
  const sourceName = source.data?.displayName || d.aSource;
  const lastNote = [...events].reverse().find((e) => e.kind === "CHANGES_REQUESTED" || e.kind === "REJECTED");
  const rawIndexError = row.item?.document?.indexingError?.message;
  const indexError = rawIndexError ? serverText(rawIndexError) : undefined;
  const synced = !!row.source;
  const locked = isLocked(row.item);
  const resource = row.item ? toResource(row.item) : null;
  const published = !!row.item && row.publication === "published";

  // The chip names the state; one note says why and what fixes it (never a second title repeating the chip).
  // The server's message may already say how to fix it; then the hint isn't added again.
  const fixHint = locked && !(rawIndexError && /remove the password|copy without|sync again|try again/i.test(rawIndexError)) ? (synced ? d.fixAtSource : d.fixReplace) : "";
  const note =
    row.processing === "failed" ? (
      <Callout tone="danger" description={[indexError || d.stoppedTryAgain, fixHint].filter(Boolean).join(" ")} />
    ) : (k === "changes" || k === "rejected") && lastNote?.message ? (
      <blockquote className="cur-tl__text">
        “<span translate="no">{lastNote.message}</span>” — {memberNames.get(lastNote.actor ?? "") || d.aReviewer}
      </blockquote>
    ) : null;

  /* ── Progress: Received → Processed → Reviewed → Published → Searchable (a submission is processed before review) ── */
  const open = row.publication === "review" || row.publication === "changes";
  const kind = DOC_TYPES[row.type].label;
  // What the pipeline chose: a submission's candidate carries the assistant's classification for its reviewer; any other
  // document, what it's filed under.
  const candidate = isCandidate(c);
  const chosen = candidate ? docAssignments(taxonomy, row.assignments).map((a) => a.concept ?? "") : acceptedConcepts(docAssignments(taxonomy, row.assignments));
  const who = audience?.label ?? t.common.collectionReaders;
  const opButton = (op: DocOp | undefined) => {
    if (!op) return undefined;
    const { label, icon: Icon } = OP_META[op];
    return (
      <Button size="sm" variant="secondary" onPress={() => onRun(op)}>
        <Icon className="i" aria-hidden />
        {label}
      </Button>
    );
  };
  const received: Step = {
    label: d.steps.received,
    state: "done",
    at: c?.createTime || row.item?.createTime,
    text:
      c?.origin === "MEMBER"
        ? d.contributedBy({ name: contributorName || d.aMember })
        : synced
          ? d.syncedFrom({ source: sourceName })
          : d.uploadedBy({ name: memberNames.get(row.item?.creator ?? "") || d.anEditor }),
  };
  const approved = ev("APPROVED");
  const reviewed: Step =
    k === "analyzing" || k === "review"
      ? { label: d.steps.reviewed, state: "current", text: d.waitingReviewer }
      : k === "changes"
        ? { label: d.steps.reviewed, state: "issue", text: d.changesRequested({ by: byName(ev("CHANGES_REQUESTED")) }), at: ev("CHANGES_REQUESTED")?.createTime }
        : k === "rejected"
          ? { label: d.steps.reviewed, state: "issue", text: d.declined({ by: byName(ev("REJECTED")) }), at: ev("REJECTED")?.createTime }
          : approved
            ? { label: d.steps.reviewed, state: "done", text: d.approved({ by: byName(approved) }), at: approved.createTime }
            : { label: d.steps.reviewed, state: "skipped", text: synced ? d.notNeededSource({ source: sourceName }) : d.notNeededEditor };
  const publishedStep: Step =
    k === "merged"
      ? { label: d.steps.published, state: "done", text: d.mergedInto }
      : row.publication === "published"
        ? { label: d.steps.published, state: "done", text: who }
        : row.publication === "unpublished"
          ? { label: d.steps.published, state: "issue", text: d.unpublishedNote, action: resource?.editable ? opButton("republish") : undefined }
          : row.publication === "rejected"
            ? { label: d.steps.published, state: "skipped", text: d.wontPublish }
            : { label: d.steps.published, state: "todo", text: d.afterReview({ who }) };
  // Processed: read → classified → indexed, in one line, with what the pipeline chose; while its run task is in flight
  // (or where it stopped), its five steps.
  const indexed = versionOf(row.item?.document?.indexedRevision) ?? versionOf(row.item?.document?.revision) ?? 1;
  const fix = processOp(row);
  const procBtn = opButton(fix === "process" || fix === "retry" || fix === "update" ? fix : undefined);
  const found = chosen.length ? `${kind} · ${chosen.map((n) => conceptLabel(taxonomy, n)).join(", ")}` : d.noConceptFound;
  const what = `${candidate ? d.classifiedForReview : `v${indexed}`} · ${found}`;
  const inFlight = live?.state === "QUEUED" || live?.state === "RUNNING";
  const task = live ?? lastFailed.data;
  const at = task ? procStepAt(procSteps(task)) : null;
  const taskSteps = task ? (
    <div className="proc-drawer-steps">
      <TaskSteps task={task} />
    </div>
  ) : undefined;
  const PROCESSED: Readonly<Record<DocRow["processing"], Omit<Step, "label">>> = {
    pending: { state: "todo", text: candidate ? d.pendingCandidate : d.pendingDocument, action: procBtn },
    processing: {
      state: "current",
      busy: true,
      text: live?.state === "QUEUED" ? t.steps.waitingSlot : at ? d.stepOf({ n: at.n, total: PROC_STEPS.length }) : d.working,
      action: taskSteps,
    },
    analyzed: { state: "done", text: `${candidate ? d.classifiedForReview : m.state.processing.analyzed.label} · ${found}` },
    held: { state: "issue", text: d.held, action: resource?.editable ? opButton("confirm") : undefined },
    ready: { state: "done", text: what },
    failed: {
      state: "issue",
      text: at ? d.failedAt({ step: at.label, error: indexError || d.stoppedHere }) : indexError || d.stopped,
      action: (
        <>
          {taskSteps}
          {procBtn ? <div className="mt-8">{procBtn}</div> : null}
        </>
      ),
    },
    outdated: {
      state: "issue",
      text: d.outdated({ changed: changedAtSource(row.item), v: indexed }),
      action: procBtn,
    },
    unsupported: { state: "skipped", text: d.unsupported },
  };
  const processedStep: Step = {
    label: d.steps.processed,
    // A new document's submission is processed before review; a new version's after it's published.
    ...((open && !isCandidate(c)) || row.publication === "rejected" || k === "merged"
      ? { state: "todo", text: open ? d.afterPublished : d.notProcessed }
      : PROCESSED[inFlight ? "processing" : row.processing]),
  };
  const searchable: Step = {
    label: d.steps.searchable,
    ...(inSearch(row)
      ? { state: "done", text: d.inSearch({ who }) }
      : row.publication === "published" && row.processing === "outdated"
        ? { state: "done", text: d.answersUse(indexed) }
        : {
            state: "todo",
            text:
              row.processing === "held"
                ? d.whenConfirmed
                : row.publication === "published"
                  ? d.whenProcessed
                  : row.publication === "unpublished" && (row.processing === "ready" || row.processing === "analyzed")
                    ? d.whenPublished
                    : d.whenBoth,
          }),
  };
  const steps = [received, processedStep, reviewed, publishedStep, searchable];

  /* ── History ── */
  const timeline: { icon: IconComponent; tone?: Tone; label: string; by?: string; text?: string; at: string }[] = events.length
    ? events.map((e) => {
        const eventKind = e.kind ?? "";
        const [icon, tone]: readonly [IconComponent, Tone | undefined] = isEventKind(eventKind) ? EVENTS[eventKind] : [ClockIcon, undefined];
        const label = isEventKind(eventKind) ? d.events[eventKind] : eventKind;
        const actor = e.actor ? memberNames.get(e.actor) : e.kind === "SUBMITTED" ? contributorName : "";
        return { icon, tone, label, by: actor, text: e.message, at: e.createTime ?? "" };
      })
    : [
        synced
          ? { icon: RefreshIcon, label: d.syncedFrom({ source: sourceName }), at: row.item?.createTime ?? row.updated }
          : { icon: UploadIcon, label: d.added, by: memberNames.get(row.item?.creator ?? "") ?? "", at: row.item?.createTime ?? row.updated },
      ];
  if (row.publication === "unpublished") timeline.push({ icon: EyeOffIcon, label: t.common.unpublished, at: row.item?.updateTime ?? "" });
  if (published && k !== "merged" && events.length) timeline.push({ icon: CheckCircleIcon, tone: "success", label: t.common.published, at: row.item?.updateTime ?? row.updated });

  return (
    <>
      <div className="drawer__section">
        <div className="row gap-8 wrap">
          <LifecycleChip lifecycle={row.lifecycle} size="md" />
        </div>
        {note ? <div className="mt-12">{note}</div> : null}
      </div>
      <div className="drawer__section">
        <h3 className="drawer__section-title">{d.progress}</h3>
        <ol className="flow-steps">
          {steps.map((s) => {
            const [Icon, tone] = s.busy ? [LoaderIcon, "accent"] : STEP_ICON[s.state];
            return (
              <li key={s.label} className={`flow-steps__item is-${s.state}${s.busy ? " is-busy" : ""}`}>
                <span className={`flow-steps__dot${tone ? ` flow-steps__dot--${tone}` : ""}`} aria-hidden="true">
                  <Icon className="i i-xs" />
                </span>
                <div className="grow">
                  <div className="t-sm">
                    <span className="medium">{s.label}</span>
                    <span className="sr-only">{d.stepState[s.state]}</span>
                  </div>
                  <div className="flow-steps__text">
                    {s.text}
                    {s.at ? <span className="muted"> · {rel(s.at)}</span> : null}
                  </div>
                  {s.action ? <div className="mt-8">{s.action}</div> : null}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      {row.item?.document?.assessment ? (
        <div className="drawer__section">
          <h3 className="drawer__section-title">{d.assessment}</h3>
          <AssessmentBody assessment={row.item.document.assessment} />
        </div>
      ) : null}
      <div className="drawer__section">
        <Disclosure title={d.history} icon={HistoryIcon} summary={events.length ? plural(events.length, "event") : undefined}>
          <ol className="cur-tl">
            {timeline.map((x, i) => (
              <li key={i} className="cur-tl__item">
                <ItemIcon icon={x.icon} tone={x.tone} size="sm" />
                <div className="grow">
                  <div className="t-sm">
                    <span className="medium">{x.label}</span>
                    {x.by ? ` · ${x.by}` : ""}
                  </div>
                  {x.text ? (
                    <div className="cur-tl__text">
                      “<span translate="no">{x.text}</span>”
                    </div>
                  ) : null}
                  <div className="t-xs muted">{fmtDateTime(x.at)}</div>
                </div>
              </li>
            ))}
          </ol>
        </Disclosure>
      </div>
      <div className="drawer__section">
        <h3 className="drawer__section-title">{d.details}</h3>
        {resource && published ? (
          <ResourceDetails resource={resource} />
        ) : row.item ? (
          <>
            <KeyValue
              pairs={[
                [
                  t.common.collection,
                  row.base ? (
                    <NextLink className="link" href={`/studio/collections/${resourceId(row.base)}`} translate="no">
                      {where || t.common.collection}
                    </NextLink>
                  ) : (
                    "—"
                  ),
                ],
                [t.common.contributor, contributorName || "—"],
                [t.common.type, kind],
                [t.common.size, fmtSize(row.item.document?.sizeBytes)],
                [d.version, `v${versionOf(row.item.document?.revision) ?? 1}`],
                [
                  d.whoCanSee,
                  <span key="who" className="row gap-6">
                    {audience ? <audience.icon className="i i-sm muted" aria-hidden /> : null}
                    {who}
                  </span>,
                ],
              ]}
            />
            {/* Its concepts once it's outside review (a submission's are the assistant's, in Review), then its document facts. */}
            {row.publication === "unpublished" ? <ConceptsByScheme assignments={row.assignments} /> : null}
            <DocumentFacts item={row.item} />
          </>
        ) : (
          <EmptyState icon={FileBlankIcon} compact title={d.unavailable.title} description={d.unavailable.description} />
        )}
      </div>
    </>
  );
}
