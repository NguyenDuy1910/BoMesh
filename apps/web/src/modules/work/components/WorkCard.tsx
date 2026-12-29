"use client";

import { Button, Dropdown, Label, Separator } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useState, type Key } from "react";

import { IconButton, StatusChip, toast } from "@/components/ui";
import {
  AlertCircleIcon,
  ChevronDownIcon,
  FileTextIcon,
  type IconComponent,
  ListChecksIcon,
  MessageIcon,
  MoreIcon,
  StopIcon,
  TimerIcon,
  TrashIcon,
} from "@/components/ui/icons";
import { flowText } from "@/i18n/messages/flow";
import { workText } from "@/i18n/messages/work";
import { errorMessage, resourceId } from "@/lib/api/client";
import { fmtNum, rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { artifactKeys, cancelOperation } from "@/modules/artifacts";
import { StepRail, flowSteps, type FlowStep } from "@/modules/flow";
import { useOperationRun } from "@/modules/operations";
import { spacesKeys } from "@/modules/spaces";
import { kindTone, toneClass } from "@/modules/templates";

import { useWorkActions } from "../actions";
import type { Standing } from "../attempt";
import { cardFace, cardLine, type CardFace } from "../card";
import { kindMeta } from "../kinds";
import { cardStatus, loadRecipe, type Artifact } from "../model";
import { useRunOperation, workKeys } from "../queries";
import { useStandings, type QuizStanding } from "../standings";

export interface WorkCardProps {
  artifact: Artifact;
  /** Opened from a space: the work page crumbs back to the space's Work tab. */
  from?: "space";
  /** The viewer owns the artifact: its ⋯, and while it is generated the card follows the run and can stop it. */
  mine: boolean;
  /** A quiz in a space the viewer runs: Draft / Published instead of where they stand on it. */
  staffQuiz?: boolean;
  /** Where the viewer stands on a quiz they started on this device. */
  standing?: QuizStanding;
  /** The section's heading already says what the cards are. */
  headed?: boolean;
  /** My other quizzes with this title, in the card's menu. */
  more?: readonly Artifact[];
}

/** A look's icon and accent; other kinds use their own (`kindMeta`, `kindTone`). */
const LOOKS: Readonly<Record<Exclude<CardFace["look"], "kind">, { icon: IconComponent; tone: string }>> = {
  practice: { icon: ListChecksIcon, tone: toneClass("amber") },
  exam: { icon: TimerIcon, tone: toneClass("purple") },
  report: { icon: FileTextIcon, tone: toneClass("blue") },
};

const lookOf = (face: CardFace, kind: Artifact["kind"]) => (face.look === "kind" ? { icon: kindMeta(kind).icon, tone: toneClass(kindTone(kind)) } : LOOKS[face.look]);

/** The card's top line, with its icon, in its accent: what it is, or `text`. */
export function CardLabel({ face, kind, text = face.label }: { face: CardFace; kind: Artifact["kind"]; text?: string }) {
  const { icon: Icon, tone } = lookOf(face, kind);
  return (
    <span className={clsx("work-label", tone)}>
      <Icon aria-hidden />
      {text}
    </span>
  );
}

/** My other quizzes with a card's title (preview `moreOf`): how each is taken and how long, where I stand, when. */
export function MoreQuizzes({ artifacts }: { artifacts: readonly Artifact[] }) {
  const t = useMessages(workText).list;
  const router = useRouter();
  const standings = useStandings(artifacts);
  return (
    <Dropdown>
      <Button size="sm" variant="ghost" className="work-more">
        {t.more(artifacts.length)}
        <ChevronDownIcon aria-hidden />
      </Button>
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={t.more(artifacts.length)} onAction={(key) => router.push(`/work/${key}`)}>
          {artifacts.map((a) => {
            const mine = standings.get(a.name ?? "");
            const face = cardFace(a, mine?.format);
            const line = cardLine(face, true);
            const s = mine?.standing;
            const { icon: Icon } = lookOf(face, a.kind);
            return (
              <Dropdown.Item key={a.name} id={resourceId(a.name)} textValue={line}>
                <Icon className="i" aria-hidden />
                <Label>{line}</Label>
                <span className="menu-item__meta">
                  {[s ? (s.taking ? t.atQuestion({ n: s.at, total: s.total }) : `${fmtNum(s.correct)}/${fmtNum(s.total)}`) : "", rel(a.updateTime)].filter(Boolean).join(" · ")}
                </span>
              </Dropdown.Item>
            );
          })}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/**
 * One piece of work (preview `gridCard`; contract §G): on top what it is and how long, in its accent (`cardLine`); the
 * title (two lines at most) — the link, stretched over the card; what is inside (`cardFace`: a quiz's topics, a report's
 * own title), two lines; at the foot when it changed and, on the right, only a state worth saying: where the viewer
 * stands on a quiz they started, a staff quiz's Draft / Published, a draft In review; then the other quizzes with its
 * title. While it is generated the foot is the run's live step. The owner's icon-only action on the top-right, on hover
 * or focus (always on touch): Stop while it is generated, else ⋯ (Open the conversation · Delete).
 */
export function WorkCard({ artifact: a, from, mine, staffQuiz = false, standing, headed = false, more }: WorkCardProps) {
  const t = useMessages(workText);
  const generating = a.state === "GENERATING";
  const face = cardFace(a, standing?.format);
  const status = cardStatus(a, { staffQuiz });

  return (
    <li className={clsx("work-card", more?.length && "work-card--set")} data-reveal-root>
      <CardLabel face={face} kind={a.kind} text={cardLine(face, headed)} />
      <NextLink className="work-card__title" href={`/work/${resourceId(a.name)}${from ? `?from=${from}` : ""}`} translate="no" title={a.displayName}>
        {face.title}
      </NextLink>
      {face.detail ? (
        <p className="work-card__detail" translate="no">
          {face.detail}
        </p>
      ) : null}
      <div className="work-card__foot">
        {generating ? (
          mine ? (
            <LiveRun artifact={a} />
          ) : (
            <LivePill steps={[]} idle={t.status.generating} />
          )
        ) : (
          <>
            <span className="work-card__meta">{rel(a.updateTime)}</span>
            {status ? (
              <StatusChip label={status.label} tone={status.tone} size="sm" icon={a.state === "FAILED" ? AlertCircleIcon : undefined} />
            ) : !staffQuiz && standing?.standing ? (
              <StandingRing standing={standing.standing} />
            ) : null}
            {more?.length ? <MoreQuizzes artifacts={more} /> : null}
          </>
        )}
      </div>
      {mine && !generating ? (
        <span className="work-card__acts reveal-on-hover">
          <CardMenu artifact={a} />
        </span>
      ) : null}
    </li>
  );
}

/** Where the viewer stands on a quiz: the question they are on, or the round's score. */
function StandingRing({ standing: s }: { standing: Standing }) {
  const t = useMessages(workText);
  const part = s.taking ? (s.at - 1) / s.total : s.correct / s.total;
  return (
    <span className={clsx("work-ring", !s.taking && "is-done")}>
      <svg viewBox="0 0 24 24" aria-hidden>
        <circle cx="12" cy="12" r="9" />
        {part > 0 ? <circle cx="12" cy="12" r="9" pathLength={100} strokeDasharray={`${part * 100} 100`} /> : null}
      </svg>
      {s.taking ? (
        t.list.atQuestion({ n: s.at, total: s.total })
      ) : (
        <>
          <span aria-hidden>{`${fmtNum(s.correct)}/${fmtNum(s.total)}`}</span>
          <span className="sr-only">{t.quiz.rightOf({ right: s.correct, total: s.total })}</span>
        </>
      )}
    </span>
  );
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
          <IconButton icon={StopIcon} tip={t.stop} size="sm" isDisabled={stopping} onPress={() => void stop()} />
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
      <IconButton icon={MoreIcon} tip={t.more} size="sm" />
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={t.more} onAction={onAction}>
          {a.conversation ? (
            <Dropdown.Item id="chat" textValue={t.openConversation}>
              <MessageIcon className="i" aria-hidden />
              <Label>{t.openConversation}</Label>
            </Dropdown.Item>
          ) : null}
          {a.conversation ? <Separator /> : null}
          <Dropdown.Item id="delete" textValue={t.delete} variant="danger">
            <TrashIcon className="i" aria-hidden />
            <Label>{t.delete}</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
