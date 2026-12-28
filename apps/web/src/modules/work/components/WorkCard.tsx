"use client";

import { Dropdown, Label, Separator } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { AlertCircle, MessageSquare, MoreHorizontal, Square, Trash2 } from "lucide-react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useSyncExternalStore, type Key } from "react";

import { IconButton, StatusChip, toast } from "@/components/ui";
import { flowText } from "@/i18n/messages/flow";
import { workText } from "@/i18n/messages/work";
import { errorMessage, resourceId } from "@/lib/api/client";
import { rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { artifactKeys, cancelOperation } from "@/modules/artifacts";
import { StepRail, flowSteps, type FlowStep } from "@/modules/flow";
import { useOperationRun } from "@/modules/operations";
import { spacesKeys } from "@/modules/spaces";
import { kindTone, toneClass } from "@/modules/templates";

import { useWorkActions } from "../actions";
import { loadAttempt, standingOf, storedAttempt, type Standing } from "../attempt";
import { kindMeta } from "../kinds";
import { cardStatus, loadRecipe, type Artifact } from "../model";
import { useRunOperation, workKeys } from "../queries";

export interface WorkCardProps {
  artifact: Artifact;
  /** Opened from a space: the work page crumbs back to the space's Work tab. */
  from?: "space";
  /** The viewer owns the artifact: its ⋯, and while it is generated the card follows the run and can stop it. */
  mine: boolean;
  /** A quiz in a space the viewer runs: Draft / Published instead of where they stand on it. */
  staffQuiz?: boolean;
}

/**
 * One piece of work (preview `gridCard`; contract §G): on top the kind's icon on a 32 px square in its accent and beside
 * it one pill from the work's real state (`cardStatus`; while it is generated, the run's live step); the title (two
 * lines at most) — the link, stretched over the card; one muted line at the foot (kind · when). The owner's icon-only
 * action on the top-right, on hover or focus (always on touch): Stop while it is generated, else ⋯ (Open the
 * conversation · Delete).
 */
export function WorkCard({ artifact: a, from, mine, staffQuiz = false }: WorkCardProps) {
  const t = useMessages(workText);
  const meta = kindMeta(a.kind);
  const generating = a.state === "GENERATING";
  const standing = useStanding(a, a.kind === "QUIZ" && a.state === "ACTIVE" && !staffQuiz);
  const status = cardStatus(a, { staffQuiz, standing });

  return (
    <li className="work-card" data-reveal-root>
      <div className="work-card__head">
        <span className={clsx("work-card__kind", toneClass(kindTone(a.kind)))} aria-hidden>
          <meta.icon />
        </span>
        {generating ? (
          mine ? (
            <LiveRun artifact={a} />
          ) : (
            <LivePill steps={[]} idle={t.status.generating} />
          )
        ) : status ? (
          <StatusChip label={status.label} tone={status.tone} icon={a.state === "FAILED" ? AlertCircle : undefined} />
        ) : null}
      </div>
      <NextLink className="work-card__title" href={`/work/${resourceId(a.name)}${from ? `?from=${from}` : ""}`} translate="no" title={a.displayName}>
        {a.displayName}
      </NextLink>
      <div className="work-card__meta">
        {meta.label}
        <span aria-hidden> · </span>
        {rel(a.updateTime)}
      </div>
      {mine && !generating ? (
        <span className="work-card__acts reveal-on-hover">
          <CardMenu artifact={a} />
        </span>
      ) : null}
    </li>
  );
}

const watchStorage = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
};

/** Where the viewer stands on a quiz, from the attempt kept on this device (`"new"` without one); followed across tabs. */
function useStanding(a: Artifact, wanted: boolean): Standing | "new" | null {
  const name = wanted ? (a.name ?? "") : "";
  const raw = useSyncExternalStore(watchStorage, () => (name ? storedAttempt(name) : null), () => null);
  const revision = a.revision ?? "";
  return useMemo(() => {
    const saved = raw && revision ? loadAttempt(name, revision) : null;
    return saved ? standingOf(saved) : "new";
  }, [raw, name, revision]);
}

/** The run's live step as the chat says it (the dots and the sweeping label), or `idle` before a step arrives. */
function LivePill({ steps, idle }: { steps: readonly FlowStep[]; idle: string }) {
  return (
    <span className="work-card__live">
      <StepRail steps={steps} compact idle={idle} />
    </span>
  );
}

/** My work being generated: its live step (the operation's stream) and Stop, on the card's top-right. */
function LiveRun({ artifact: a }: { artifact: Artifact }) {
  const t = useMessages(workText).run;
  const ft = useMessages(flowText);
  const { id } = useWorkspace();
  const client = useQueryClient();
  const operation = useRunOperation(a, a.name ? loadRecipe(a.name)?.operation : null);
  const run = useOperationRun(operation);
  const steps = flowSteps(ft, run.steps, () => undefined);
  const [stopping, setStopping] = useState(false);

  const stop = async () => {
    if (!operation) return;
    setStopping(true);
    try {
      await cancelOperation(operation);
      await Promise.all([
        client.invalidateQueries({ queryKey: workKeys.operation(id, operation) }),
        client.invalidateQueries({ queryKey: artifactKeys.one(id, resourceId(a.name)) }),
        client.invalidateQueries({ queryKey: workKeys.list(id) }),
      ]);
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
      setStopping(false);
    }
  };

  return (
    <>
      <LivePill steps={steps} idle={t.making({ noun: kindMeta(a.kind).noun })} />
      {operation ? (
        <span className="work-card__acts reveal-on-hover">
          <IconButton icon={Square} tip={t.stop} size="sm" isDisabled={stopping} onPress={() => void stop()} />
        </span>
      ) : null}
    </>
  );
}

/** ⋯ on my card (preview `work-card-more`): back to the conversation that made it, and Delete — the list stays. */
function CardMenu({ artifact: a }: { artifact: Artifact }) {
  const t = useMessages(workText).item;
  const router = useRouter();
  const client = useQueryClient();
  const { id } = useWorkspace();
  const actions = useWorkActions(a);
  const onAction = (key: Key) => {
    if (key === "chat" && a.conversation) router.push(`/chat/${resourceId(a.conversation)}`);
    else if (key === "delete")
      void actions.remove({ leave: false }).then(() => {
        // A space's Work tab reads its own list.
        if (a.space) void client.invalidateQueries({ queryKey: spacesKeys.artifacts(id, resourceId(a.space)) });
      });
  };
  return (
    <Dropdown>
      <IconButton icon={MoreHorizontal} tip={t.more} size="sm" />
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={t.more} onAction={onAction}>
          {a.conversation ? (
            <Dropdown.Item id="chat" textValue={t.openConversation}>
              <MessageSquare className="i" aria-hidden />
              <Label>{t.openConversation}</Label>
            </Dropdown.Item>
          ) : null}
          {a.conversation ? <Separator /> : null}
          <Dropdown.Item id="delete" textValue={t.delete} variant="danger">
            <Trash2 className="i" aria-hidden />
            <Label>{t.delete}</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
