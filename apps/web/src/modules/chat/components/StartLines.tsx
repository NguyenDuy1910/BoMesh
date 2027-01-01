"use client";

import { Skeleton } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { useId, type ReactNode } from "react";

import { CheckIcon } from "@/components/ui/icons";

export interface StartLine {
  id: string;
  text: string;
  /** What it is about, muted at the end. */
  note?: string;
  onPress: () => void;
}

interface Props {
  title: string;
  lines: readonly StartLine[];
  /** The line whose document is attached; lines that attach nothing leave it out. */
  value?: string | null;
  /** Before the title. */
  lead?: ReactNode;
  /** At the end of the heading. */
  link?: { href: string; label: string };
  /** Short words: three abreast. */
  isShort?: boolean;
  /** This many placeholders instead of the lines. */
  pending?: number;
  id?: string;
  className?: string;
}

/**
 * What to choose from under New chat's composer (preview `lines`): one quiet line each, no frames and no pictures, the
 * chosen one filled. The document it attaches shows itself in the composer.
 */
export function StartLines({ title, lines, value, lead, link, isShort, pending, id, className }: Props) {
  const heading = useId();
  return (
    <section className={clsx("start-lines", isShort && "start-lines--short", className)} id={id} aria-labelledby={heading} aria-busy={pending ? true : undefined}>
      <div className="start-lines__head">
        {lead}
        <h2 className="start-lines__title" id={heading} translate="no">
          {title}
        </h2>
        {link ? (
          <NextLink className="link-button" href={link.href} prefetch={false}>
            {link.label}
          </NextLink>
        ) : null}
      </div>
      <div className="start-lines__list">
        {pending
          ? Array.from({ length: pending }, (_, i) => (
              <span key={i} className="start-line">
                <Skeleton className="skeleton--line" style={{ width: "46%" }} />
              </span>
            ))
          : lines.map((line) => (
              <button key={line.id} type="button" className="start-line" aria-pressed={value === undefined ? undefined : line.id === value} translate="no" onClick={line.onPress}>
                <span className="start-line__text">{line.text}</span>
                {line.note ? <span className="start-line__note">{line.note}</span> : null}
                {line.id === value ? (
                  <span className="start-line__check" aria-hidden>
                    <CheckIcon className="i i-sm" />
                  </span>
                ) : null}
              </button>
            ))}
      </div>
    </section>
  );
}
