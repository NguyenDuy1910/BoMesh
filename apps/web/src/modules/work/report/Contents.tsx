"use client";

import { Button, Spinner } from "@heroui/react";
import { memo, useCallback, type ReactNode } from "react";

import { AlertIcon, CheckIcon, CircleDashedIcon, PlusIcon } from "@/components/ui/icons";

import { anchors, useLayout, useReview, useTools } from "./context";
import { insertSection, newHeadingTitle, sectionsOf, type Section } from "./model";

type PartState = "written" | "writing" | "notWritten" | "hasGaps";

/** A part's state as an icon with its words for screen readers and on hover: never by colour alone. */
function StateMark({ state }: { state: PartState }) {
  const t = useTools().t.contents;
  const icon: Record<PartState, ReactNode> = {
    written: <CheckIcon className="i i-sm" aria-hidden />,
    writing: <Spinner size="sm" />,
    notWritten: <CircleDashedIcon className="i i-sm" aria-hidden />,
    hasGaps: <AlertIcon className="i i-sm" aria-hidden />,
  };
  return (
    <span className={`rp-toc__state is-${state}`} title={t[state]}>
      {icon[state]}
      <span className="sr-only">{t[state]}</span>
    </span>
  );
}

/** Where a section stands: a chapter that only groups sections carries no mark. */
function stateOf(s: Section, writingIndex: number | null): PartState | null {
  if (writingIndex === s.index) return "writing";
  if (s.empty) return "notWritten";
  if (s.hasGap) return "hasGaps";
  return s.blocks.length ? "written" : null;
}

/** One line of the contents. Plain values in, so a pause in typing draws again only the lines that changed. */
const Entry = memo(function Entry({ id, label, state, look, go }: { id: string; label: string; state: PartState | null; look: string; go: (id: string) => void }) {
  return (
    <li>
      <button type="button" className={`rp-toc__item ${look}`} onClick={() => go(id)}>
        <span className="rp-toc__label" translate="no">
          {label}
        </span>
        {state ? <StateMark state={state} /> : null}
      </button>
    </li>
  );
});

/**
 * The report's parts in order — cover, front parts, every heading with its computed number, references — each going
 * to its place, with a mark on what is being written, not written yet or still has gaps.
 */
export const ReportContents = memo(function ReportContents({ writingIndex, onGo }: { writingIndex: number | null; onGo?: () => void }) {
  const { t, jump, doc, setRenaming } = useTools();
  const { report, labels, canEdit } = useLayout();
  const { outline: sections, checks } = useReview();
  const go = useCallback(
    (id: string) => {
      onGo?.();
      jump(id);
    },
    [onGo, jump],
  );
  const coverGap = checks.some((c) => c.code === "cover_gap");
  const frontGaps = new Set(checks.filter((c) => c.code === "front_gap").map((c) => c.key));
  const referenceGap = checks.some((c) => c.code === "reference_incomplete");
  const addChapter = () => {
    let start = -1;
    const done = doc.edit((r) => {
      const placed = insertSection(r, sectionsOf(r).length, { level: 1, title: newHeadingTitle(r.header.language, 1), numbered: true });
      start = sectionsOf(placed.report)[placed.index - 1]!.heading.start;
      return placed.report;
    });
    if (!done || start < 0) return;
    onGo?.();
    setRenaming(start);
  };
  return (
    <nav className="rp-toc" aria-label={t.contents.title}>
      <ul className="rp-toc__list">
        <Entry id={anchors.cover} label={t.contents.cover} state={coverGap ? "hasGaps" : null} look="is-quiet" go={go} />
        {report.header.front.map((part) => (
          <Entry key={part} id={anchors.front(part)} label={labels.front[part]} state={frontGaps.has(part) ? "hasGaps" : null} look="is-quiet" go={go} />
        ))}
        {sections.map((s) => {
          const number = s.number ? (s.level === 1 ? `${labels.chapter} ${s.number}. ` : `${s.number}. `) : "";
          return <Entry key={s.index} id={anchors.section(s.index)} label={`${number}${s.title}`} state={stateOf(s, writingIndex)} look={`rp-toc__item--l${s.level}`} go={go} />;
        })}
        <Entry id={anchors.references} label={labels.references} state={referenceGap ? "hasGaps" : null} look="rp-toc__item--l1" go={go} />
      </ul>
      {sections.length ? null : <p className="rp-toc__empty">{t.contents.empty}</p>}
      {canEdit ? (
        <Button size="sm" variant="ghost" className="rp-toc__add" onPress={addChapter}>
          <PlusIcon className="i" aria-hidden />
          {t.contents.addChapter}
        </Button>
      ) : null}
    </nav>
  );
});
