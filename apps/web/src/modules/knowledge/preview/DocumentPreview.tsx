"use client";

import { Button, Modal } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { FileIcon } from "@/components/ui/FileIcon";
import { IconButton } from "@/components/ui/IconButton";
import {
  ArrowUpRightIcon,
  AskIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  DownloadIcon,
  LockIcon,
  QuoteIcon,
  SearchIcon,
} from "@/components/ui/icons";
import { knowledgeText } from "@/i18n/messages/knowledge";
import { ApiError, resourceId } from "@/lib/api/client";
import { relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import { RequestAccessCta } from "../bases/components/RequestAccessDialog";
import { ResDot } from "../components/ResourceRow";
import { TrustChip, useTrust } from "../components/TrustChip";
import { locationLabel } from "../content/reference";
import type { Resource } from "../model";
import { useDocumentOperations } from "../operations";
import { askHref, readerHref, revisionNumber } from "../reader/links";
import { DocumentSurface, type SurfaceCitation, type SurfaceHighlight, type SurfaceMarks } from "../reader/components/DocumentSurface";
import { QuoteCard } from "../reader/components/ReaderParts";
import { useItem, useKnowledgeModel } from "../queries";
import type { PreviewCitation, PreviewRequest } from "./store";

/** What the preview shows right now: one citation of a list, or the single document it was opened with. */
interface Showing {
  item: string;
  /** The citation in focus; `null` for a plain open (a card, a search result without a reference). */
  citation: PreviewCitation | null;
  page?: number;
  q: string;
  from?: string;
  collection?: string;
}

function showing(request: PreviewRequest, index: number): Showing | null {
  const list = request.citations ?? [];
  if (list.length) {
    const c = list[Math.max(0, Math.min(index, list.length - 1))];
    if (!c) return null;
    return { item: c.item, citation: c, q: "", from: request.from, collection: c.collection };
  }
  if (!request.item) return null;
  return { item: request.item, citation: null, page: request.page, q: request.q ?? "", from: request.from, collection: request.collection };
}

/* ═══════════════ The Original: the document's own pages ═══════════════ */

function PreviewOriginal({
  show,
  resource: r,
  revision,
  citations,
  hit,
  onTotal,
}: {
  show: Showing;
  resource: Resource;
  /** The cited revision's number when it isn't the current one. */
  revision?: string;
  citations: readonly PreviewCitation[];
  hit: number;
  onTotal: (total: number) => void;
}) {
  const ops = useDocumentOperations();
  // A search is tokenised the way the Reader does; it needs a processed document.
  const highlight = useMemo<SurfaceHighlight | undefined>(() => (r.readable && show.q ? { q: show.q, cited: false } : undefined), [r.readable, show.q]);
  // The citation in focus, and the other citations of this document's same revision drawn lighter.
  const c = show.citation;
  const citation = useMemo<SurfaceCitation | undefined>(
    () =>
      c
        ? {
            quote: c.quote,
            location: c.location,
            highlights: c.highlights,
            others: citations.filter((x) => x !== c && x.item === c.item && x.revision === c.revision).flatMap((x) => x.highlights),
          }
        : undefined,
    [c, citations],
  );
  const [total, setTotal] = useState(0);
  const onMarks = useCallback((m: SurfaceMarks) => setTotal(m.total), []);
  useEffect(() => onTotal(total), [total, onTotal]);
  const focusHit = total ? ((hit % total) + total) % total : -1;
  return (
    <DocumentSurface
      document={r}
      revision={revision}
      variant="preview"
      highlight={highlight}
      citation={citation}
      focusHit={focusHit}
      page={show.page}
      onMarks={onMarks}
      onDownload={() => void ops.download(r)}
    />
  );
}

/* ═══════════════ The reading bar ═══════════════ */

function ReadingBar({
  show,
  citations,
  index,
  onStep,
  hit,
  total,
  onHit,
}: {
  show: Showing;
  citations: readonly PreviewCitation[];
  index: number;
  onStep: (delta: number) => void;
  hit: number;
  total: number;
  onHit: (delta: number) => void;
}) {
  const t = useMessages(knowledgeText).preview;
  if (show.citation) {
    const where = locationLabel(show.citation);
    return (
      <div className="pv-bar">
        <span className="pv-bar__label">
          <QuoteIcon className="i i-sm" aria-hidden />
          <span>{t.cited}</span>
          {where ? (
            <span className="pv-bar__where truncate" translate="no">
              <span aria-hidden>· </span>
              {where}
            </span>
          ) : null}
        </span>
        <span className="grow" />
        {citations.length > 1 ? (
          <>
            <span className="pv-bar__count num">{t.passage({ at: index + 1, total: citations.length })}</span>
            <IconButton icon={ChevronUpIcon} tip={t.previousPassage} size="sm" isDisabled={index === 0} onPress={() => onStep(-1)} />
            <IconButton icon={ChevronDownIcon} tip={t.nextPassage} size="sm" isDisabled={index >= citations.length - 1} onPress={() => onStep(1)} />
          </>
        ) : null}
      </div>
    );
  }
  if (!show.q) return null;
  const at = total ? ((hit % total) + total) % total : 0;
  return (
    <div className="pv-bar">
      <span className="pv-bar__label">
        <SearchIcon className="i i-sm" aria-hidden />
        <span className="truncate">{t.matches({ q: show.q })}</span>
      </span>
      <span className="grow" />
      <span className="pv-bar__count num" aria-live="polite">
        {total ? `${at + 1}/${total}` : t.noMatches}
      </span>
      <IconButton icon={ChevronUpIcon} tip={t.previousMatch} size="sm" isDisabled={total < 2} onPress={() => onHit(-1)} />
      <IconButton icon={ChevronDownIcon} tip={t.nextMatch} size="sm" isDisabled={total < 2} onPress={() => onHit(1)} />
    </div>
  );
}

/* ═══════════════ The preview ═══════════════ */

/** Trust next to the metadata, but only when it means something (Verified or Review due). */
function MetaTrust({ resource }: { resource: Resource }) {
  const trust = useTrust(resource);
  if (trust.state !== "verified" && trust.state !== "review") return null;
  return (
    <span className="pv-meta__trust">
      <TrustChip resource={resource} />
    </span>
  );
}

/**
 * A citation from a document the caller can't open (preview `M['doc-preview']` without access): the
 * quote itself, so the claim can still be checked, and Request access when its collection is known
 * (the API answers 403 alike for missing and unshared documents and names no collection).
 */
function LockedPreview({ show, onClose }: { show: Showing; onClose: () => void }) {
  const t = useMessages(knowledgeText);
  const base = useItem(show.collection ?? null);
  const locked = base.data?.access === "LOCKED" ? base.data : null;
  return (
    <Modal.Backdrop isOpen onOpenChange={(o) => !o && onClose()} isDismissable>
      <Modal.Container placement="auto">
        <Modal.Dialog aria-label={t.common.unavailable}>
          <Modal.CloseTrigger aria-label={t.common.close} />
          <Modal.Header>
            <span className="modal__icon">
              <LockIcon className="i" aria-hidden />
            </span>
            <Modal.Heading>{t.common.unavailable}</Modal.Heading>
            <p className="modal__description">{t.common.unavailableDescription}</p>
          </Modal.Header>
          {show.citation?.quote ? (
            <Modal.Body>
              <QuoteCard quote={show.citation.quote} where={locationLabel(show.citation)} />
              {locked ? (
                <p className="pv-quote__note">{t.preview.askOwners({ name: locked.displayName ?? "" })}</p>
              ) : null}
            </Modal.Body>
          ) : null}
          <Modal.Footer>
            {locked ? (
              <div className="modal__footer-start">
                <RequestAccessCta base={locked} size="md" />
              </div>
            ) : null}
            <Button variant="primary" onPress={onClose}>
              {t.common.close}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

/**
 * The shared document preview (preview `M['doc-preview']`): the document's Original, the one rendering of it.
 * A citation opens its revision's Original (GetItemPreview `?revision=`) with its Highlights drawn — boxes over the
 * PDF pages, cell ranges in the grid — or its quote marked in text; the quote shows above the file when the passage
 * can't be marked. The reading bar steps through the citations in the same view. A plain open shows the current
 * Original, matching words highlighted. Three actions, all visible (two quiet ones don't need a ⋯): Download (ghost),
 * Ask about this document (secondary, processed documents only) and Open full document (primary, the Reader at the
 * same citation). No Save, editing or sharing: the row it was opened from already offers those, and the rest lives
 * in the Reader.
 */
export function DocumentPreview({ request, onClose }: { request: PreviewRequest; onClose: () => void }) {
  const router = useRouter();
  const m = useMessages();
  const t = useMessages(knowledgeText);
  const ops = useDocumentOperations();
  const citations = request.citations ?? [];
  const start = request.start ?? Math.max(0, request.n ? citations.findIndex((c) => c.n === request.n) : 0);
  const [index, setIndex] = useState(start);
  const [hit, setHit] = useState(0);
  const [total, setTotal] = useState(0);

  const show = showing(request, index);
  const itemId = resourceId(show?.item ?? "");
  // Opened from a list: draw from the listed item at once (title, cover as page 1) while GetItem loads.
  const listed = !citations.length && request.listed && resourceId(request.listed.name) === itemId ? request.listed : undefined;
  const item = useItem(itemId || null, { placeholder: listed });
  const { toResource } = useKnowledgeModel();
  const r = item.data ? toResource(item.data) : null;
  const c = show?.citation ?? null;

  if (!show) return null;
  if (item.error instanceof ApiError && (item.error.isNotFound || item.error.status === 403)) return <LockedPreview show={show} onClose={onClose} />;

  const open = (href: string) => {
    onClose();
    router.push(href);
  };
  const title = r?.title || t.common.document;
  const href = readerHref({ item: show.item, reference: c, q: show.q, page: c ? undefined : show.page, from: show.from });
  // A citation reads the revision it was made from; the current one keeps its cover as page 1.
  const cited = c ? revisionNumber(c.revision) : undefined;
  const revision = cited && cited !== revisionNumber(r?.item.document?.revision) ? String(cited) : undefined;

  let body: ReactNode;
  if (r) {
    body = <PreviewOriginal key={`${show.item}:${revision ?? ""}`} show={show} resource={r} revision={revision} citations={citations} hit={hit} onTotal={setTotal} />;
  } else {
    body = (
      <div className="pv-doc" aria-busy="true" aria-label={m.common.loading}>
        <span className="skeleton block" style={{ height: 420, borderRadius: "var(--radius-lg)" }} />
      </div>
    );
  }
  return (
    <Modal.Backdrop isOpen onOpenChange={(o) => !o && onClose()} isDismissable>
      <Modal.Container placement="auto" scroll="inside">
        <Modal.Dialog className="modal__dialog--preview" aria-label={title}>
          <Modal.CloseTrigger aria-label={t.common.close} />
          <Modal.Header>
            <span className="modal__icon">
              <FileIcon type={r?.ext} mime={r?.mime} name={r?.fileName} />
            </span>
            <div className="grow" style={{ minWidth: 0 }}>
              <Modal.Heading translate="no" title={title}>
                {title}
              </Modal.Heading>
              {/* A <div>: the trust chip's tooltip trigger is a <div>, which a <p> cannot contain. */}
              <div className="modal__description">
                <span className="pv-meta">
                  <span>{r?.typeMeta.label ?? t.common.document}</span>
                  {r?.base && !r.isPersonal ? (
                    <>
                      <ResDot />
                      <span translate={r.base.personal ? undefined : "no"}>{r.base.displayName}</span>
                    </>
                  ) : null}
                  {r?.updated ? (
                    <>
                      <ResDot />
                      <span>{t.common.updated({ when: relInline(r.updated) })}</span>
                    </>
                  ) : null}
                  {r ? <MetaTrust resource={r} /> : null}
                </span>
              </div>
            </div>
          </Modal.Header>
          <div className="modal__head">
            {c || r?.readable ? (
              <ReadingBar
                show={show}
                citations={citations}
                index={index}
                onStep={(d) => {
                  setIndex((i) => Math.max(0, Math.min(citations.length - 1, i + d)));
                  setHit(0);
                }}
                hit={hit}
                total={total}
                onHit={(d) => setHit((h) => h + d)}
              />
            ) : null}
          </div>
          <Modal.Body>{body}</Modal.Body>
          <Modal.Footer>
            {r ? (
              <Button variant="ghost" className="pv-act" aria-label={t.common.download} onPress={() => void ops.download(r)}>
                <DownloadIcon className="i" aria-hidden />
                <span>{t.common.download}</span>
              </Button>
            ) : null}
            {r?.readable ? (
              <Button variant="secondary" className="pv-act" aria-label={t.common.askAboutDocument} onPress={() => open(askHref(show.item))}>
                <AskIcon className="i" aria-hidden />
                <span>{t.common.askAboutDocument}</span>
              </Button>
            ) : null}
            <Button variant="primary" onPress={() => open(href)}>
              <ArrowUpRightIcon className="i" aria-hidden />
              {t.preview.openFull}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
