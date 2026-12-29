"use client";

import { buttonVariants } from "@heroui/react";
import NextLink from "next/link";

import { EmptyState, Gate, Pager } from "@/components/ui";
import { WorkIcon } from "@/components/ui/icons";
import { spacesText } from "@/i18n/messages/spaces";
import { useMessages } from "@/lib/i18n";
import { WorkGrid, WorkGridSkeleton } from "@/modules/work";

import { useSpaceArtifactPages } from "../queries";
import type { SpaceView } from "./context";
import { useSpaceModes } from "./spaceModes";

const PAGE = 20;

/** Work (preview `workTab`): the same work cards as /work. The space's one job (New chat's mode that makes quizzes, in
 *  this space: `useSpaceModes`) starts from the empty state, or above the cards where the header lacks it. */
export function WorkTab({ view }: { view: SpaceView }) {
  const t = useMessages(spacesText);
  const works = useSpaceArtifactPages(view.sid, PAGE);
  const job = useSpaceModes(view.space).find((m) => m.kind === "QUIZ");
  const rows = works.data?.artifacts ?? [];
  const start = (variant: "primary" | "tertiary") =>
    job ? (
      <NextLink href={job.href([])} className={buttonVariants({ variant })}>
        <job.icon aria-hidden />
        {job.label}
      </NextLink>
    ) : null;
  const empty = (
    <EmptyState
      icon={WorkIcon}
      boxed
      title={t.work.emptyTitle}
      description={view.staff ? t.work.emptyStaff : t.work.emptyMember}
      actions={start(view.newInHeader ? "tertiary" : "primary")}
    />
  );

  return (
    <>
      {!view.newInHeader && job && rows.length ? (
        <div className="toolbar">
          <div className="toolbar__end">{start("tertiary")}</div>
        </div>
      ) : null}
      <Gate query={works} skeleton={<WorkGridSkeleton cards={4} />} isEmpty={!rows.length && works.page === 1} empty={empty}>
        <WorkGrid artifacts={rows} from="space" />
        {works.page > 1 || works.hasNext ? <Pager page={works.page} pageSize={PAGE} total={works.total} pageCount={rows.length} hasNext={works.hasNext} onPageChange={works.setPage} /> : null}
      </Gate>
    </>
  );
}
