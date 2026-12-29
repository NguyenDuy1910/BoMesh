"use client";

import NextLink from "next/link";

import { IconButton } from "@/components/ui";
import { AlertCircleIcon, ArrowRightIcon, ChevronDownIcon, TrashIcon } from "@/components/ui/icons";
import { workText } from "@/i18n/messages/work";
import { resourceId } from "@/lib/api/client";
import { rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import { useWorkActions } from "../actions";
import { cardFace } from "../card";
import { kindMeta } from "../kinds";
import type { Artifact } from "../model";
import type { QuizStanding } from "../standings";
import { CardLabel, MoreQuizzes } from "./WorkCard";

export interface GoOnProps {
  artifacts: readonly Artifact[];
  standings: ReadonlyMap<string, QuizStanding>;
  /** By a quiz's name: my other quizzes with its title. */
  more: ReadonlyMap<string, readonly Artifact[]>;
}

/** Quizzes in the middle (preview `goOn`): each a wide card with where the viewer is and the words that lead back in. */
export function GoOn({ artifacts, standings, more }: GoOnProps) {
  const t = useMessages(workText).list;
  return (
    <ul className="work-goon" aria-label={t.goOn}>
      {artifacts.map((a) => {
        const mine = standings.get(a.name ?? "");
        const at = mine?.standing?.taking ? mine.standing : null;
        const face = cardFace(a, mine?.format);
        const others = more.get(a.name ?? "");
        return (
          <li key={a.name} className={`work-go work-look--${face.look}`}>
            <div className="work-go__top">
              <CardLabel face={face} kind={a.kind} />
              {others ? <MoreQuizzes artifacts={others} /> : null}
            </div>
            <NextLink className="work-go__title" href={`/work/${resourceId(a.name)}`} translate="no">
              {face.title}
            </NextLink>
            {face.detail ? (
              <p className="work-go__detail" translate="no">
                {face.detail}
              </p>
            ) : null}
            <div className="work-go__foot">
              {at ? (
                <>
                  <span className="work-go__track" aria-hidden>
                    <span style={{ width: `${((at.at - 1) / at.total) * 100}%` }} />
                  </span>
                  <span className="num">{t.atQuestion({ n: at.at, total: at.total })}</span>
                </>
              ) : null}
              {/* The title is the link, stretched over the card: this only says where it leads. */}
              <span className="work-go__on" aria-hidden>
                {t.goOn}
                <ArrowRightIcon />
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** My work that couldn't be made (preview `failedLine`): one line, folded; each opens its page (Try again) or is deleted. */
export function FailedWork({ artifacts }: { artifacts: readonly Artifact[] }) {
  const t = useMessages(workText).list;
  return (
    <details className="work-failed">
      <summary>
        <AlertCircleIcon className="i i-sm" aria-hidden />
        {t.failed(artifacts.length)}
        <ChevronDownIcon className="i i-sm work-failed__chev" aria-hidden />
      </summary>
      <ul>
        {artifacts.map((a) => (
          <FailedRow key={a.name} artifact={a} />
        ))}
      </ul>
    </details>
  );
}

function FailedRow({ artifact: a }: { artifact: Artifact }) {
  const t = useMessages(workText).item;
  const actions = useWorkActions(a);
  return (
    <li className="work-failed__row">
      <NextLink className="work-failed__title truncate" href={`/work/${resourceId(a.name)}`} translate="no">
        {a.displayName}
      </NextLink>
      <span className="work-failed__meta">
        {kindMeta(a.kind).label}
        <span aria-hidden> · </span>
        {rel(a.updateTime)}
      </span>
      <IconButton icon={TrashIcon} tip={t.delete} size="sm" onPress={() => void actions.remove({ leave: false })} />
    </li>
  );
}
