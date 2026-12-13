"use client";

import NextLink from "next/link";
import { useState, type MouseEvent, type ReactNode } from "react";

import { FileIcon } from "@/components/ui/FileIcon";
import { knowledgeText } from "@/i18n/messages/knowledge";
import { useMessages } from "@/lib/i18n";

import type { DocumentCover } from "../api";
import { clip, conceptOrder, type Resource } from "../model";
import { openDocumentPreview } from "../preview/store";
import { useKnowledgeModel } from "../queries";
import { readerHref } from "../reader/links";
import { conceptLabel, conceptPathText } from "../taxonomy";
import { HighlightText } from "./HighlightText";
import { SaveButton } from "./ResourceActions";

export interface ResourceCardProps {
  resource: Resource;
  /** Search query: highlights the title, summary and matching text. */
  q?: string;
  /** Matching text from search (the hit's content reference quote and its location), previewed when the cover has no image. */
  match?: { text: string; where?: string } | null;
  /** Leave the concept tag out: every card in the set shares the same first concept, which the page already says. */
  hideConcept?: boolean;
  /** What selecting the card does; default opens the shared document preview. */
  onOpen?: (resource: Resource) => void;
  /** Where the card lives (`originParam`), so the preview's Open full document leads back here. */
  from?: string;
}

/**
 * Document card (preview `X.res.card`; DESIGN_SYSTEM "Document card"): recognise a document and judge it without opening
 * it — its cover (the top of its first page) in one 16:10 frame, its file icon and title, what it is for (summary) and its
 * first concept (+n). Everything comes with the list item: a card never reads the document's content. The title is the
 * card's link, stretched over the whole card: selecting it opens the document preview, its address (`/doc/:id`) opens the
 * Reader in a new tab. Save is its own button above the link. Freshness, trust and ⋯ live in the list layout, the preview
 * and the Reader.
 */
export function ResourceCard({ resource: r, q = "", match, hideConcept = false, onOpen, from }: ResourceCardProps) {
  const t = useMessages(knowledgeText);
  const { taxonomy } = useKnowledgeModel();
  const open = () => (onOpen ? onOpen(r) : openDocumentPreview({ item: r.name, listed: r.item, q: q || undefined, from }));
  /** A plain click opens the preview; modified and middle clicks keep the link's own behaviour (the Reader in a new tab). */
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open();
  };
  const concepts = hideConcept ? [] : conceptOrder(taxonomy, r.assignments);
  // An unreachable cover image (storage host down, expired link) falls back like a missing one; remembered per URL
  // so re-renders don't retry it.
  const [broken, setBroken] = useState<string | null>(null);
  const preview = cardPreview(r, q, match, broken, setBroken);
  return (
    <article className="doc-card">
      <div className="doc-card__media" aria-hidden>
        {preview ?? <TypeTile resource={r} />}
      </div>
      <SaveButton resource={r} className="doc-card__save" name={t.actions.saveDocument} />
      <div className="doc-card__body">
        <div className="doc-card__head">
          <FileIcon type={r.ext} mime={r.mime} size="sm" />
          <h3 className="doc-card__title" title={r.fileName || r.title} translate="no">
            <NextLink className="doc-card__link" href={readerHref({ item: r.id, q: q || undefined, from })} prefetch={false} onClick={onClick}>
              <HighlightText text={r.title} q={q} />
              <span className="sr-only">{` · ${r.typeMeta.label}`}</span>
            </NextLink>
          </h3>
        </div>
        {r.summary ? (
          <p className="doc-card__about" title={r.summary} translate="no">
            <HighlightText text={r.summary} q={q} />
          </p>
        ) : null}
        {concepts.length ? (
          // The first concept as a tag, the rest as +n with their names in its tooltip: a card shows one, never cuts two.
          <div className="doc-card__tags">
            <span className="doc-card__tag" title={conceptPathText(taxonomy, concepts[0])} translate="no">
              {conceptLabel(taxonomy, concepts[0])}
            </span>
            {concepts.length > 1 ? (
              <span className="doc-card__tag doc-card__tag--more" title={concepts.slice(1).map((c) => conceptLabel(taxonomy, c)).join(", ")}>
                {`+${concepts.length - 1}`}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}

/**
 * Card preview (preview `X.res.preview`): the cover image; else, when searching, the matching text the search
 * returned; else the cover's text in its format's shape. `null` → the typed tile. Decorative: the card's
 * text says the same for assistive tech.
 */
function cardPreview(r: Resource, q: string, match: ResourceCardProps["match"], broken: string | null, onBroken: (url: string) => void): ReactNode {
  const c = r.cover;
  const image = c?.imageUri && c.imageUri !== broken ? c.imageUri : undefined;
  if (c && image) return coverView(c, image, onBroken);
  if (q && match?.text) {
    return (
      <div className="doc-thumb doc-thumb--focus" aria-hidden inert>
        <div className="doc-focus" translate="no">
          <div className="doc-focus__head">
            <span className="doc-focus__title">{r.typeMeta.label}</span>
            {match.where ? <span className="doc-focus__page">{match.where}</span> : null}
          </div>
          <p>
            <HighlightText text={clip(match.text, 240)} q={q} />
          </p>
        </div>
      </div>
    );
  }
  return c ? coverView(c, undefined, onBroken) : null;
}

/**
 * One cover in its format's shape, inside the card's fixed 16:10 frame (nothing shifts while images load).
 * PAGE / TEXT: a portrait paper, top-aligned, fading at the bottom; SLIDE: a 16:9 slide; SHEET: a mini grid
 * with column letters and row numbers; IMAGE: the picture, cropped to fill. `null` when there is nothing to draw.
 */
function coverView(c: DocumentCover, image: string | undefined, onBroken: (url: string) => void): ReactNode {
  const img = image ? (
    // eslint-disable-next-line @next/next/no-img-element -- signed storage URL, stable within its window; the optimizer would re-sign it
    <img className="doc-cover__img" src={image} alt="" width={c.widthPixels} height={c.heightPixels} loading="lazy" decoding="async" draggable={false} onError={() => onBroken(image)} />
  ) : null;
  const title = c.title ? <p className="doc-cover__title">{c.title}</p> : null;
  const lines = c.lines ?? [];
  switch (c.kind) {
    case "IMAGE":
      return img ? (
        <div className="doc-thumb doc-thumb--image" aria-hidden inert>
          {img}
        </div>
      ) : null;
    case "SLIDE":
      if (!img && !title && !lines.length) return null;
      return (
        <div className="doc-thumb doc-thumb--slide" aria-hidden inert>
          <div className="doc-cover__slide" translate="no">
            {img ?? (
              <div className="doc-cover__text">
                {title}
                {lines.length ? (
                  <ul>
                    {lines.slice(0, 4).map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            )}
          </div>
        </div>
      );
    case "SHEET": {
      if (img) {
        return (
          <div className="doc-thumb doc-thumb--sheet" aria-hidden inert>
            {img}
          </div>
        );
      }
      const cells = c.cells ?? [];
      if (cells.length) {
        const cols = Math.max(...cells.map((row) => row.length));
        return (
          <div className="doc-thumb doc-thumb--sheet" aria-hidden inert>
            <table className="doc-cover__grid" translate="no">
              <thead>
                <tr>
                  <th />
                  {Array.from({ length: cols }, (_, j) => (
                    <th key={j}>{String.fromCharCode(65 + j)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cells.map((row, i) => (
                  <tr key={i}>
                    <th>{i + 1}</th>
                    {Array.from({ length: cols }, (_, j) => (
                      <td key={j}>{row[j] ?? ""}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      break;
    }
  }
  if (!img && !title && !lines.length) return null;
  return (
    <div className={c.kind === "TEXT" ? "doc-thumb doc-thumb--page doc-thumb--text" : "doc-thumb doc-thumb--page"} aria-hidden inert>
      <div className="doc-cover__paper" translate="no">
        {img ?? (
          <div className="doc-cover__text">
            {title}
            {lines.map((l, i) => (
              <p key={i}>{l}</p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** No cover (not made yet, or nothing to show): the format's tile, centred on its tone — the card's title is right below. */
function TypeTile({ resource: r }: { resource: Resource }) {
  const tone = r.typeMeta.tone ?? "default";
  return (
    <div className={`doc-thumb doc-thumb--blank doc-thumb--${tone}`} aria-hidden>
      <FileIcon type={r.ext} mime={r.mime} size="lg" />
    </div>
  );
}
