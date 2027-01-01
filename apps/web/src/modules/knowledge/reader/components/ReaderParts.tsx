"use client";

import { Button, buttonVariants } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { Fragment, useEffect, useState, type ReactNode, type RefObject } from "react";

import { PageChrome } from "@/components/shell/page-chrome";
import { EmptyState } from "@/components/ui/EmptyState";
import { FileIcon } from "@/components/ui/FileIcon";
import { IconButton } from "@/components/ui/IconButton";
import {
  AlertCircleIcon,
  ClockIcon,
  DownloadIcon,
  FileBlankIcon,
  FileTextIcon,
  InfoIcon,
  LoaderIcon,
  LockIcon,
  PlayIcon,
  RetryIcon,
  XIcon,
} from "@/components/ui/icons";
import { SectionTabs } from "@/components/ui/SectionTabs";
import { readerText } from "@/i18n/messages/reader";
import { relInline, fmtDateTime } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import type { Resource } from "../../model";

/** Below this reader width the rail overlays the page (preview `RAIL_MIN`). */
export const RAIL_MIN = 1024;

/** Width of the reader (`.rdr`), which is what the preview's container rules follow. */
export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/**
 * Phones: the head slides away while reading down and comes back on the way up (preview
 * `headHidden`, applied by CSS on narrow screens only). Also marks `#main.is-past-hero` so the
 * top row shows the title while the head is away.
 */
export function useCollapsingHead(scroll: RefObject<HTMLElement | null>, head: RefObject<HTMLElement | null>, key: string): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const sc = scroll.current;
    const root = head.current?.parentElement;
    if (!sc) return;
    if (head.current && root) root.style.setProperty("--rdr-head-h", `${head.current.offsetHeight}px`);
    let last = sc.scrollTop;
    let state = false;
    const apply = (want: boolean) => {
      if (want === state) return;
      state = want;
      setHidden(want);
      document.getElementById("main")?.classList.toggle("is-past-hero", want);
    };
    const onScroll = () => {
      const top = sc.scrollTop;
      const dy = top - last;
      last = top;
      apply(top <= 48 ? false : dy > 4 ? true : dy < -4 ? false : state);
    };
    sc.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      sc.removeEventListener("scroll", onScroll);
      document.getElementById("main")?.classList.remove("is-past-hero");
      setHidden(false);
    };
  }, [scroll, head, key]);
  return hidden;
}

/** "Updated 2 days ago" (or "Submitted …") with the exact time on hover. */
export function Updated({ at, kind = "updated" }: { at?: string; kind?: "updated" | "submitted" }) {
  const t = useMessages(readerText);
  return <span title={fmtDateTime(at)}>{t.parts[kind]({ when: relInline(at) })}</span>;
}

/** Interface text holding content values (names): each value kept from page translation (`translate="no"`), in order. */
export function withNames(text: string, names: readonly string[]): ReactNode {
  const parts: ReactNode[] = [];
  let rest = text;
  for (const name of names) {
    const at = name ? rest.indexOf(name) : -1;
    if (at < 0) continue;
    parts.push(
      rest.slice(0, at),
      <span key={parts.length} translate="no">
        {name}
      </span>,
    );
    rest = rest.slice(at + name.length);
  }
  parts.push(rest);
  return parts;
}

/** Meta line items joined by the preview's dot. */
export function Meta({ parts, className = "rdr-head__meta" }: { parts: ReadonlyArray<ReactNode>; className?: string }) {
  const shown = parts.filter(Boolean);
  return (
    <span className={className}>
      {shown.map((p, i) => (
        <Fragment key={i}>
          {i ? (
            <span className="res-dot" aria-hidden>
              ·
            </span>
          ) : null}
          {p}
        </Fragment>
      ))}
    </span>
  );
}

export interface ReaderHeadProps {
  resource: Resource;
  chips: ReactNode;
  meta: ReadonlyArray<ReactNode>;
  headRef?: RefObject<HTMLElement | null>;
  /** The find-in-document bar (`.rdr-hits`). */
  children?: ReactNode;
  /** The loading contract's fade-in (`useAppear`) for a document read after the first paint. */
  appear?: string;
}

/**
 * The document's identity under the top row (preview `.rdr-head`): file tile, title with chips, meta
 * and the find-in-document bar. Ask, Save and ⋯ sit in the top row with the trail.
 */
export function ReaderHead({ resource: r, chips, meta, headRef, children, appear }: ReaderHeadProps) {
  return (
    <header className="rdr-head" id="rdr-head" ref={headRef}>
      <div className={clsx("rdr-head__row", appear)}>
        <FileIcon type={r.ext} mime={r.mime} name={r.fileName} size="lg" />
        <div className="rdr-head__main">
          <div className="rdr-head__title-row">
            <h1 className="rdr-head__title" title={r.title} translate="no">
              {r.title}
            </h1>
            {chips}
          </div>
          <Meta parts={meta} />
        </div>
      </div>
      {children}
    </header>
  );
}

/** A citation's own words and where they are (preview `X.cite.quoteCard`): shown when the passage can't be marked in the file, or can't be read at all. */
export function QuoteCard({ quote, where }: { quote: string; where?: string }) {
  return (
    <figure className="doc-quote">
      <blockquote translate="no">{quote}</blockquote>
      {where ? <figcaption translate="no">{where}</figcaption> : null}
    </figure>
  );
}

export interface RailProps {
  /** About · Related; omitted for a single titled panel. */
  tabs?: { id: string; label: string }[];
  tab?: string;
  onTab?: (id: string) => void;
  /** Title of a panel without tabs. */
  title?: string;
  onClose: () => void;
  bodyRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}

/** Side panel (preview `.rdr-rail`) with its scrim for the overlay layout. */
export function Rail({ tabs, tab = "", onTab, title, onClose, bodyRef, children }: RailProps) {
  const t = useMessages(readerText);
  return (
    <>
      <aside className="rdr-rail" aria-label={title ?? t.parts.panel}>
        <div className="rdr-rail__head">
          {tabs ? (
            <SectionTabs items={tabs} active={tab} onChange={(id) => onTab?.(id)} label={t.parts.panel} className="tabs" />
          ) : (
            <h2 className="rdr-rail__title">{title}</h2>
          )}
          <IconButton icon={XIcon} tip={t.parts.closePanel} size="sm" onPress={onClose} />
        </div>
        <div className="rdr-rail__body" id="rdr-rail-body" ref={bodyRef}>
          {children}
        </div>
      </aside>
      <div className="rdr-scrim" onClick={onClose} aria-hidden />
    </>
  );
}

/* ═══════════════ States ═══════════════ */

export function SkeletonPage() {
  const m = useMessages();
  return (
    <div className="doc-page" aria-busy="true" aria-label={m.common.loading}>
      <div className="stack gap-12">
        <span className="skeleton skeleton--title" style={{ width: "55%" }} />
        {[92, 86, 95, 70, 0, 40, 90, 84, 60].map((w, i) =>
          w ? <span key={i} className="skeleton skeleton--line" style={{ width: `${w}%` }} /> : <span key={i} style={{ height: 12 }} />,
        )}
      </div>
    </div>
  );
}

export function RailSkeleton() {
  return (
    <div className="stack gap-12">
      {[80, 64, 92, 50].map((w) => (
        <span key={w} className="skeleton skeleton--line" style={{ width: `${w}%` }} />
      ))}
    </div>
  );
}

/**
 * Not found or archived (preview `notAvailable`), or not visible to the caller (`locked`, preview
 * `noAccess` without a readable collection: the API answers 403 alike whether or not it exists).
 */
export function Unavailable({
  title,
  description,
  locked = false,
  actions,
}: {
  title?: string;
  description?: string;
  locked?: boolean;
  actions?: ReactNode;
}) {
  const msg = useMessages();
  const t = useMessages(readerText);
  return (
    <>
      <PageChrome crumbs={[{ label: msg.nav.knowledge, href: "/knowledge" }, { label: t.parts.unavailableCrumb }]} />
      <div className="rdr-msg">
        <EmptyState
          icon={locked ? LockIcon : FileBlankIcon}
          title={title ?? t.parts.unavailable}
          description={description ?? t.parts.unavailableDesc}
          actions={
            actions ?? (
              <NextLink href="/knowledge" className={buttonVariants({ variant: "primary" })}>
                {t.parts.goToBrowse}
              </NextLink>
            )
          }
          boxed
        />
      </div>
    </>
  );
}

export interface ProcessingNoteProps {
  resource: Resource;
  /** Processing error (`indexingError.message`). */
  error?: string;
  /** The caller may process it (`ingestionRuns.create`). */
  canProcess: boolean;
  processing: boolean;
  onProcess: () => void;
}

/**
 * What someone may want to do about processing, as a quiet line above the file (document_viewer.md: processing never
 * hides the file). Only search and citations wait for processing; Ask reads the file as it is. So a file of one's own
 * waiting for it says nothing, and one in a shared collection tells only who can process it that search can't find it yet.
 * A shared file that couldn't be processed says so to everyone.
 */
export function ProcessingNote({ resource: r, error, canProcess, processing, onProcess }: ProcessingNoteProps) {
  const text = useMessages(readerText);
  const t = text.processing;
  const doc = r.item.document;
  const state = doc?.contentState === "FAILED" ? "FAILED" : doc?.indexingState;
  if (state === "SUCCEEDED" || state === "OUTDATED") return null;
  if (state !== "UNSUPPORTED" && doc?.contentState !== "FAILED" && (r.isPersonal || (state !== "FAILED" && !canProcess))) return null;
  const action = (label: string, Icon: typeof PlayIcon) =>
    canProcess ? (
      <Button size="sm" variant="ghost" onPress={onProcess} isPending={processing}>
        <Icon className="i" aria-hidden />
        {label}
      </Button>
    ) : null;
  const note = (icon: ReactNode, title: string, detail: ReactNode, act: ReactNode = null, tone?: "danger") => (
    <div className={clsx("doc-proc", tone && `doc-proc--${tone}`)} role="status">
      {icon}
      <span className="doc-proc__text">
        <span className="doc-proc__title">{title}</span>
        <span>{detail}</span>
      </span>
      {act}
    </div>
  );
  switch (state) {
    case "RUNNING":
      return note(<LoaderIcon className="i i-sm spin" aria-hidden />, t.running, t.runningDesc);
    case "UNSUPPORTED":
      return note(<InfoIcon className="i i-sm" aria-hidden />, t.unsupported, t.unsupportedDesc);
    case "FAILED":
      return note(
        <AlertCircleIcon className="i i-sm" aria-hidden />,
        t.failed,
        canProcess ? error || t.failedDesc : t.askOwner({ error: error || t.failedDesc, collection: r.base?.displayName || t.itsCollection }),
        action(text.retry, RetryIcon),
        "danger",
      );
    default:
      return note(<ClockIcon className="i i-sm" aria-hidden />, t.pending, t.pendingDesc, action(t.process, PlayIcon));
  }
}

/** A document (or one of its versions) with nothing to draw, and what to do instead. */
export function NothingToShow({ title, description, actions }: { title?: string; description?: string; actions?: ReactNode }) {
  const t = useMessages(readerText);
  return (
    <div className="doc-state">
      <EmptyState icon={FileTextIcon} title={title ?? t.parts.nothingToShow} description={description ?? t.parts.nothingToShowDesc} actions={actions} />
    </div>
  );
}

/** A representation cut at the engine's bounds: what is shown, and the original's download for the rest. */
export function CutNotice({ children, onDownload }: { children: ReactNode; onDownload: () => void }) {
  const t = useMessages(readerText);
  return (
    <p className="doc-gap doc-gap--action">
      <span>{children}</span>
      <Button size="sm" variant="ghost" onPress={onDownload}>
        <DownloadIcon className="i" aria-hidden />
        {t.download}
      </Button>
    </p>
  );
}
