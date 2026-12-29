"use client";

import { Spinner } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import type { MouseEvent, ReactNode } from "react";

import { FileIcon, fileExt, fileLabel } from "@/components/ui";
import { AlertCircleIcon, AlertIcon, LockIcon, XIcon } from "@/components/ui/icons";
import { artifactsText } from "@/i18n/messages/artifacts";
import { resourceId } from "@/lib/api/client";
import { fmtSize } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import type { DocumentCover, Item } from "@/modules/knowledge/api";
import { DocCover } from "@/modules/knowledge/components/DocCover";
import { openDocumentPreview } from "@/modules/knowledge/preview/store";
import { useItem } from "@/modules/knowledge/queries";

import type { ChipFile } from "../attachments";

/** A cover is made when the content arrives, seconds after an upload: a fresh document without one is read again. */
const COVER_POLL_MS = 2000;
const COVER_WAIT_MS = 120_000;
const coverPending = (item: Item | undefined) =>
  !!item && !item.document?.cover && item.document?.contentState !== "FAILED" && Date.now() - Date.parse(item.createTime ?? "") < COVER_WAIT_MS ? COVER_POLL_MS : false;

export interface FileCardProps {
  /** The file name (or a reference's title). */
  name: string;
  mime?: string;
  /** Full item name once the file is stored: the card opens the document preview. */
  item?: string;
  /** The muted line when nothing is in progress: the collection of a reference, the size, a tag. */
  meta?: string;
  /** What the file is doing or why it can't be used; replaces `meta`. */
  state?: string;
  /** Uploading (with `progress`) or being prepared (with a spinner): it can't be opened yet. */
  busy?: "upload" | "prep";
  progress?: number;
  /** `warn`: work can't read it; `danger`: it couldn't be attached. */
  tone?: "warn" | "danger";
  /** A reference the reader can no longer open. */
  locked?: boolean;
  /** The muted line is the card's tag (the unfinished file a report continues): tinted. */
  tagged?: boolean;
  /** The first page as the caller already has it; else it is read from the stored document. */
  cover?: DocumentCover;
  /** The native tooltip: the full name by default. */
  title?: string;
  onRemove?: () => void;
}

/**
 * File card (preview `X.chatFiles.fileCard`; DESIGN_SYSTEM "File card"): one small box per attached file — on top the
 * document itself (its cover: the first page, slide, sheet or picture, made when the content arrives; the type tile
 * until then), under it the name and one muted line (the state while it isn't ready, else the type with `meta`);
 * × in the corner while it can be removed. A stored file opens the document preview; its address (`/doc/:id`) opens
 * the Reader in a new tab.
 */
export function FileCard({ name, mime, item, meta, state, busy, progress, tone, locked, tagged, cover, title, onRemove }: FileCardProps) {
  const t = useMessages(artifactsText).chip;
  const live = useItem(!cover && !busy && !locked && tone !== "danger" ? item : null, { refetchEvery: coverPending });
  const shownCover = cover ?? live.data?.document?.cover;
  const ext = fileExt({ mime, name });
  const shown = ext && name.toLowerCase().endsWith(`.${ext}`) ? name.slice(0, -ext.length - 1) : name;
  const openable = !!item && !locked && !busy && tone !== "danger";
  const onOpen = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openDocumentPreview({ item: item! });
  };
  const tile = (cls: string, icon: ReactNode) => (
    <div className={`doc-thumb doc-thumb--blank ${cls}`} aria-hidden>
      {icon}
    </div>
  );
  let media: ReactNode;
  if (tone === "danger") media = tile("doc-thumb--danger", <AlertCircleIcon className="i file-card__warn" aria-hidden />);
  else if (locked) media = tile("", <LockIcon className="i" aria-hidden />);
  else media = <DocCover cover={shownCover} fallback={tile("", <FileIcon size="lg" mime={mime} name={name} />)} />;
  const line = state || [fileLabel({ mime, name }), meta].filter(Boolean).join(" · ");
  return (
    <div
      className={clsx("file-card", openable && "is-open", busy && "is-busy", tone === "warn" && "is-bad", tone === "danger" && "is-err", locked && "is-locked", tagged && "is-draft")}
      role="group"
      aria-label={[name, meta, state].filter(Boolean).join(", ")}
      title={title ?? name}
    >
      <div className="file-card__media">{media}</div>
      <span className="file-card__body">
        <span className="file-card__name truncate" translate="no">
          {shown}
        </span>
        <span className="file-card__meta num">
          {busy === "prep" ? <Spinner size="sm" /> : tone === "warn" ? <AlertIcon className="i i-xs file-card__warn" aria-hidden /> : null}
          <span className="truncate" translate={state ? undefined : "no"}>
            {line}
          </span>
        </span>
      </span>
      {openable ? <NextLink className="file-card__open" href={`/doc/${resourceId(item)}`} prefetch={false} aria-label={t.open(name)} onClick={onOpen} /> : null}
      {onRemove ? (
        <button type="button" className="file-card__x" aria-label={t.removeName(name)} title={t.remove} onClick={onRemove}>
          <XIcon className="i i-xs" aria-hidden />
        </button>
      ) : null}
      {busy === "upload" ? <span className="file-card__bar" style={{ width: `${progress ?? 0}%` }} /> : null}
    </div>
  );
}

/**
 * An attachment as its card (preview `chipHtml`): in a composer with its progress and × (`onRemove`), on a sent message
 * or a run's request without. A knowledge reference says its collection, an upload its size.
 */
export function AttachmentCard({ file, onRemove }: { file: ChipFile; onRemove?: () => void }) {
  const m = useMessages();
  const t = useMessages(artifactsText).chip;
  const inComposer = !!onRemove;
  const removable = inComposer && (file.ready !== false || !!file.error) ? onRemove : undefined;
  if (file.error) return <FileCard name={file.name} mime={file.mime} tone="danger" state={t.cantAttach} title={file.error} onRemove={removable} />;
  const uploading = file.progress != null && file.progress < 100;
  const reading = inComposer && file.ready === false && !uploading;
  const meta = file.kind === "ref" ? (file.locked ? t.noAccess : file.base || m.nav.knowledge) : file.size ? fmtSize(file.size) : undefined;
  return (
    <FileCard
      name={file.name}
      mime={file.mime}
      item={file.item}
      meta={meta}
      state={uploading ? t.uploading(Math.round(file.progress!)) : reading ? t.reading : undefined}
      busy={uploading ? "upload" : reading ? "prep" : undefined}
      progress={file.progress ?? undefined}
      locked={file.locked}
      cover={file.cover}
      onRemove={removable}
    />
  );
}
