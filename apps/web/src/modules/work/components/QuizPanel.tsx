"use client";

import { buttonVariants } from "@heroui/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { confirm, EmptyState, ErrorState, IconButton, SkeletonRows } from "@/components/ui";
import { ExpandIcon, XIcon } from "@/components/ui/icons";
import { artifactsText } from "@/i18n/messages/artifacts";
import { workText } from "@/i18n/messages/work";
import { resourceId } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { setLeaveGuard } from "@/modules/artifacts/panel-bus";
import { withoutMathMarks } from "@/modules/chat/math";
import { useSpace } from "@/modules/spaces";

import { useWorkActions } from "../actions";
import { kindMeta } from "../kinds";
import type { Artifact } from "../model";
import { useWorkItem } from "../queries";
import { FailedRun, GeneratingRun } from "./GenerationFlow";
import { MathText } from "./MathText";
import { QuizCanvas, type CanvasHold } from "./QuizCanvas";
import { QuizText } from "./QuizView";

/**
 * The quiz a conversation is making, beside it (preview `liveView` in a `split__panel`): the same questions as its page
 * shows while they are written, then the finished ones to read and change. Taking it is its page's.
 */
export function QuizPanel({ artifact: name, onClose }: { artifact: string; onClose: () => void }) {
  const { sources, quiz, live } = useMessages(workText);
  const query = useWorkItem(name);
  const a = query.data;
  const title = a?.displayName || kindMeta("QUIZ").label;
  const href = `/work/${resourceId(name)}`;
  const done = a?.state === "ACTIVE";
  return (
    <aside className="split__panel split__panel--wide wk-panel" aria-label={withoutMathMarks(title)}>
      <div className="panel__header wk-head">
        <h2 className="panel__title truncate" translate="no">
          <MathText text={title} />
        </h2>
        {done ? (
          <Link className={buttonVariants({ size: "sm", variant: "primary" })} href={href}>
            {quiz.take}
          </Link>
        ) : (
          <IconButton icon={ExpandIcon} tip={live.openPage} size="sm" href={href} />
        )}
        <IconButton icon={XIcon} tip={sources.close} size="sm" onPress={onClose} />
      </div>
      <div className="panel__body wk-body">
        {query.isError ? <ErrorState error={query.error} onRetry={() => void query.refetch()} boxed={false} /> : !a ? <SkeletonRows rows={6} /> : <PanelBody key={a.name} artifact={a} />}
      </div>
    </aside>
  );
}

function PanelBody({ artifact: a }: { artifact: Artifact }) {
  const { item } = useMessages(workText);
  const { discard } = useMessages(artifactsText).panel;
  const { member } = useWorkspace();
  const space = useSpace(a.space ? resourceId(a.space) : "").data ?? null;
  const actions = useWorkActions(a);
  const flush = useRef<() => Promise<void>>(async () => undefined);
  const [held, setHeld] = useState<CanvasHold>(null);
  /* Closing the panel over a question open in its form asks first, as a file being edited does. */
  useEffect(() => {
    setLeaveGuard(held === "edit" ? () => confirm({ title: discard.title, description: discard.description, confirmLabel: discard.confirm, tone: "danger" }) : null);
    return () => setLeaveGuard(null);
  }, [held, discard]);
  const isOwner = !!a.owner && a.owner === member?.name;
  if (a.state === "DELETED") return <EmptyState title={item.missingTitle} description={item.missingText} />;
  if (held || (a.quizDraft && !a.revision)) return <QuizCanvas artifact={a} onHold={setHeld} />;
  if (a.state === "GENERATING" && !a.revision) return <GeneratingRun artifact={a} />;
  if (a.state === "FAILED") return <FailedRun artifact={a} isOwner={isOwner} actions={actions} />;
  return <QuizText artifact={a} canEdit={isOwner} space={space} actions={actions} flush={flush} panel={null} setPanel={() => undefined} />;
}
