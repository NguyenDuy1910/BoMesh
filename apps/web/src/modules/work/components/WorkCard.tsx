"use client";

import { Button } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Square } from "lucide-react";
import NextLink from "next/link";
import { useState } from "react";

import { toast } from "@/components/ui";
import { flowText } from "@/i18n/messages/flow";
import { workText } from "@/i18n/messages/work";
import { errorMessage, resourceId } from "@/lib/api/client";
import { rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { artifactKeys, cancelOperation } from "@/modules/artifacts";
import { StepRail, flowSteps } from "@/modules/flow";
import { useOperationRun } from "@/modules/operations";

import { kindMeta } from "../kinds";
import { loadRecipe, workStatus, workSummary, type Artifact } from "../model";
import { useRunOperation, workKeys } from "../queries";
import { WorkStatusChip, WorkTile } from "./parts";
import { WorkThumb } from "./WorkThumb";

export interface WorkCardProps {
  artifact: Artifact;
  /** Opened from a space: the work page crumbs back to the space's Work tab. */
  from?: "space";
  /** Name of the artifact's space, shown after the summary (omit inside a space). */
  spaceName?: string;
  /** Work shared with you: the owner's name ("From …"). */
  ownerName?: string;
  /** The viewer runs the artifact's space (a quiz shows Draft / Published). */
  staffQuiz?: boolean;
  /** The viewer owns the artifact: while it is generated, the card follows the run and can stop it. */
  mine?: boolean;
}

/**
 * One piece of work in the grid (preview `X.workCard`; contract §E, §G): a thumbnail of the document on the kind's
 * tone (a white sheet: title, date, then its first heading and lines once the card is in view), the title (the link,
 * stretched over the whole card), `kind · N sources · space`, when it was last updated, the status chip. While it is
 * being generated the card has no thumbnail: it shows the assistant's current step on the compact rail, and Stop —
 * the only control a card ever carries.
 */
export function WorkCard({ artifact, from, spaceName, ownerName, staffQuiz, mine }: WorkCardProps) {
  const t = useMessages(workText);
  const id = resourceId(artifact.name);
  const generating = artifact.state === "GENERATING";
  // A "Draft" chip already names the kind: the summary doesn't repeat it.
  const summary = workSummary(artifact, { kind: workStatus(artifact, { staffQuiz })?.label !== kindMeta(artifact.kind).label });
  const meta = [summary, spaceName, ownerName ? t.item.from({ name: ownerName }) : ""].filter(Boolean).join(" · ");
  return (
    <article className={clsx("card card--action work-card", generating && "is-live", !generating && "has-thumb")}>
      {generating ? (
        <div className="work-card__top">
          <WorkTile kind={artifact.kind} />
          <WorkStatusChip artifact={artifact} staffQuiz={staffQuiz} />
        </div>
      ) : (
        <div className="work-card__top">
          <WorkThumb artifact={artifact} />
          <WorkStatusChip artifact={artifact} staffQuiz={staffQuiz} />
        </div>
      )}
      <NextLink className="work-card__title clamp-2" href={`/work/${id}${from ? `?from=${from}` : ""}`} translate="no" title={artifact.displayName}>
        {artifact.displayName}
      </NextLink>
      {meta ? (
        <div className="work-card__meta truncate" translate="no">
          {meta}
        </div>
      ) : null}
      {generating && mine ? <LiveRun artifact={artifact} /> : <div className="work-card__foot">{rel(artifact.updateTime)}</div>}
    </article>
  );
}

/** The assistant's current step (the operation's live stream) and Stop, for my work being generated. */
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
      <div className="work-card__run">
        <StepRail steps={steps} compact idle={t.making({ noun: kindMeta(a.kind).noun })} />
      </div>
      <div className="work-card__foot">
        <span>{rel(a.updateTime)}</span>
        {operation ? (
          <Button size="sm" variant="tertiary" className="work-card__stop" isDisabled={stopping} onPress={() => void stop()}>
            <Square aria-hidden />
            {t.stop}
          </Button>
        ) : null}
      </div>
    </>
  );
}
