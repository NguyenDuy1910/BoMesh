"use client";

import { Spinner } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { Fragment, type MouseEvent, type ReactNode } from "react";

import { FileIcon } from "@/components/ui/FileIcon";
import { SectionTabs } from "@/components/ui/SectionTabs";
import { libraryText } from "@/i18n/messages/library";
import { fmtSize } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import { DocCover } from "../../components/DocCover";
import { HighlightText } from "../../components/HighlightText";
import { ResourceMenu, SaveButton, type MenuEntry } from "../../components/ResourceActions";
import { TypeTile } from "../../components/ResourceCard";
import { ResDot } from "../../components/ResourceRow";
import type { DocTypeId, Resource } from "../../model";
import { openDocumentPreview } from "../../preview/store";
import { readerHref } from "../../reader/links";
import type { Upload } from "../my-files";

/** File kinds people tell apart at a glance; each file class falls in one (preview `KINDS`). */
export const KINDS = {
  docs: ["pdf", "word", "markdown", "html", "plain_text", "data"],
  slides: ["presentation"],
  sheets: ["spreadsheet"],
} as const satisfies Record<string, readonly DocTypeId[]>;
export type Kind = keyof typeof KINDS;
export const KIND_IDS = Object.keys(KINDS) as Kind[];

/** A list's kinds as underline tabs with its tools at their end; nothing when it needs neither. */
export function ViewBar({ kinds, kind, onKind, children }: { kinds: readonly Kind[]; kind: Kind | "all"; onKind: (kind: Kind | "all") => void; children?: ReactNode }) {
  const t = useMessages(libraryText).kinds;
  const tabs = kinds.length > 1 || kind !== "all";
  if (!tabs && !children) return null;
  return (
    <div className="lib-views">
      {tabs ? (
        <SectionTabs
          items={(["all", ...KIND_IDS.filter((k) => kinds.includes(k) || k === kind)] as const).map((id) => ({ id, label: t[id] }))}
          active={kind}
          onChange={(id) => onKind(id as Kind | "all")}
          label={t.label}
        />
      ) : (
        <span className="grow" />
      )}
      {children ? <div className="lib-views__tools">{children}</div> : null}
    </div>
  );
}

export function Gallery({ children }: { children: ReactNode }) {
  return <div className="lib-gallery">{children}</div>;
}

export function GallerySkeleton({ tiles }: { tiles: number }) {
  return (
    <div className="lib-gallery" aria-hidden>
      {Array.from({ length: tiles }, (_, i) => (
        <div key={i} className="lib-tile">
          <span className="skeleton lib-tile__media" />
          <div className="lib-tile__text">
            <span className="skeleton skeleton--line" style={{ width: "70%" }} />
            <span className="skeleton skeleton--line" style={{ width: "30%", height: 10 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** What a file needs its owner to know, over its picture; `progress` (0–1) draws the bar along the frame's foot. */
export function TileState({ icon, danger, progress, tip, children, action }: { icon?: ReactNode; danger?: boolean; progress?: number; tip?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <>
      <span className={clsx("lib-tile__state", danger && "lib-tile__state--danger")} title={tip}>
        {icon ?? <Spinner size="sm" />}
        <span className={action ? "lib-tile__state-text" : undefined}>{children}</span>
        {action}
      </span>
      {progress === undefined ? null : <span className="lib-tile__bar" style={{ "--p": `${Math.round(progress * 100)}%` } as React.CSSProperties} />}
    </>
  );
}

export interface LibTileProps {
  resource: Resource;
  /** One quiet line under the title; the last part gives way first. */
  meta: readonly (string | undefined)[];
  q?: string;
  /** Where the tile lives (`originParam`). */
  from: string;
  /** Show Save (Saved). */
  save?: boolean;
  state?: ReactNode;
  tone?: "busy" | "failed";
  extra?: readonly MenuEntry[];
}

/**
 * One file of Saved or My files (preview `X.libTile`): a soft frame with its first page standing in it, its title and one
 * quiet line. The title is the tile's link, stretched over it: a plain click opens the preview. ⋯ (and Save) show on hover
 * or keyboard focus, beside the title on touch.
 */
export function LibTile({ resource: r, meta, q = "", from, save, state, tone, extra }: LibTileProps) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openDocumentPreview({ item: r.name, listed: r.item, q: q || undefined, from });
  };
  const parts = meta.filter((m): m is string => !!m);
  return (
    <article className={clsx("lib-tile", tone && `is-${tone}`)} aria-busy={tone === "busy" || undefined}>
      <div className="lib-tile__media">
        <DocCover cover={r.cover} fallback={<TypeTile resource={r} />} />
        {state}
      </div>
      <div className="lib-tile__text">
        <h3 className="lib-tile__title" title={r.title} translate="no">
          <NextLink className="lib-tile__link" href={readerHref({ item: r.id, q: q || undefined, from })} prefetch={false} onClick={onClick}>
            <HighlightText text={r.title} q={q} />
          </NextLink>
        </h3>
        <p className="lib-tile__meta">
          {parts.map((m, i) => (
            <Fragment key={m}>
              {i ? <ResDot /> : null}
              <span>{m}</span>
            </Fragment>
          ))}
        </p>
      </div>
      <div className="lib-tile__tools">
        {save ? <SaveButton resource={r} /> : null}
        <ResourceMenu resource={r} extra={extra} />
      </div>
    </article>
  );
}

/** A file still on its way up. */
export function UploadTile({ upload: u }: { upload: Upload }) {
  const t = useMessages(libraryText).files;
  return (
    <article className="lib-tile is-busy" aria-busy="true">
      <div className="lib-tile__media">
        <div className="doc-thumb doc-thumb--blank" aria-hidden>
          <FileIcon name={u.name} size="lg" />
        </div>
        <TileState progress={u.progress}>{t.uploading(Math.round(u.progress * 100))}</TileState>
      </div>
      <div className="lib-tile__text">
        <h3 className="lib-tile__title" title={u.name} translate="no">
          {u.name}
        </h3>
        <p className="lib-tile__meta">{fmtSize(u.size)}</p>
      </div>
    </article>
  );
}
