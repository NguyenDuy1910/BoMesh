"use client";

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ErrorState, IconButton } from "@/components/ui";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/ui/icons";
import { samplesText } from "@/i18n/messages/samples";
import { useMessages } from "@/lib/i18n";
import { saveFile } from "@/modules/artifacts/api";
import { MIME } from "@/modules/artifacts/model";
import { highlightPage } from "@/modules/knowledge/content/reference";
import type { CitedRegions } from "@/modules/knowledge/reader/highlights";
import { PdfWait, useBlobUrl } from "@/modules/work/components/PdfPages";

import { sampleId, type Sample, type SampleCitation } from "../api";
import { useSampleFile } from "../queries";

/* pdf.js loads only with the pages (the reader's own viewer and its lazy chunk). */
const PdfViewer = lazy(() => import("@/modules/knowledge/reader/components/PdfView").then((m) => ({ default: m.PdfViewer })));
const nothing = () => undefined;
const noRefresh = async () => undefined;

/** Which passage of the source is looked at. */
export interface SourceFocus {
  /** The passages the result rests on, in reading order; the ones the reader may see now. */
  citations: readonly SampleCitation[];
  /** Index in `citations`; null: none in focus. */
  at: number | null;
  /** Steps through them (an answer, a report); absent for a quiz, whose passages follow its questions. */
  onStep?: (at: number) => void;
}

/** Whose work the document is and the licence that lets it be shared: what open licences ask to show. */
function SourceCredit({ origin: o }: { origin: NonNullable<NonNullable<Sample["source"]>["origin"]> }) {
  return (
    <p className="smp-source__credit">
      <a href={o.uri} target="_blank" rel="noopener noreferrer" translate="no">
        {o.title}
      </a>
      <span translate="no">{o.authors}</span>
      {o.licenseUri ? (
        <a href={o.licenseUri} target="_blank" rel="noopener noreferrer">
          {o.license}
        </a>
      ) : (
        <span>{o.license}</span>
      )}
    </p>
  );
}

/**
 * The document a sample was made from, with the passage in focus marked where it stands and brought into view (preview
 * `sourcePane`); its other passages are marked lighter. The pages are drawn by the reader's PDF viewer.
 */
export function SourcePane({ sample, focus }: { sample: Sample; focus: SourceFocus }) {
  const t = useMessages(samplesText).page;
  const id = sampleId(sample);
  const file = useSampleFile(id, "SOURCE");
  const url = useBlobUrl(file.data);
  const root = useRef<HTMLDivElement | null>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const attach = useCallback((el: HTMLDivElement | null) => {
    root.current = el;
    setScroller(el);
  }, []);
  const [ready, setReady] = useState(false);
  const { citations, at, onStep } = focus;
  const current = at === null ? undefined : citations[at];
  const page = highlightPage(current?.highlights);
  const regions = useMemo<CitedRegions>(
    () => ({ focus: current?.highlights ?? [], others: onStep ? citations.filter((c) => c !== current).flatMap((c) => c.highlights ?? []) : [] }),
    [citations, current, onStep],
  );
  const name = sample.source?.displayName ?? "";
  const total = sample.source?.pageCount ?? 0;

  /* The passage in focus, a third down the pane; on the first look without a glide. */
  const looked = useRef(false);
  useEffect(() => {
    if (!scroller || !ready || !page) return;
    const target = scroller.querySelector<HTMLElement>(".doc-pdf__hl.is-focus") ?? scroller.querySelector<HTMLElement>(`[data-page="${page}"]`);
    if (!target) return;
    const top = scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight / 3;
    const still = !looked.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    looked.current = true;
    scroller.scrollTo({ top: Math.max(0, top), behavior: still ? "auto" : "smooth" });
  }, [scroller, ready, page, current]);

  const step = (to: number) => onStep?.(to);
  return (
    <section className="smp-source" aria-label={t.source}>
      <header className="smp-source__head">
        <h2 className="smp-source__name" title={name} translate="no">
          {name}
        </h2>
        {onStep && citations.length > 1 ? (
          <div className="smp-source__steps" role="group" aria-label={t.passages}>
            <IconButton icon={ChevronLeftIcon} tip={t.previous} size="sm" isDisabled={!at} onPress={() => step((at ?? 0) - 1)} />
            <span className="num">
              {(at ?? 0) + 1}/{citations.length}
            </span>
            <IconButton icon={ChevronRightIcon} tip={t.next} size="sm" isDisabled={(at ?? 0) >= citations.length - 1} onPress={() => step((at ?? 0) + 1)} />
          </div>
        ) : null}
        {total ? <span className="smp-source__at num">{page ? t.pageOf({ page, total }) : t.pages(total)}</span> : null}
      </header>
      {!onStep && !current ? <p className="smp-source__hint">{t.hint}</p> : null}
      <div className="smp-source__scroll" ref={attach}>
        {file.isError ? (
          <ErrorState error={file.error} onRetry={() => file.refetch()} compact />
        ) : url && file.data ? (
          <Suspense fallback={<PdfWait text={t.openingSource} />}>
            <PdfViewer
              fileKey={`${id}:source`}
              representation={{ kind: "PDF", uri: url, mimeType: MIME.pdf, sizeBytes: String(file.data.size) }}
              refresh={noRefresh}
              regions={regions}
              focusHit={-1}
              page={page}
              onMarks={nothing}
              onPages={() => setReady(true)}
              onDownload={() => file.data && saveFile({ blob: file.data, fileName: sample.source?.fileName ?? `${name}.pdf` })}
              bar={false}
              scrollRef={root}
              scroller={scroller}
            />
          </Suspense>
        ) : (
          <PdfWait text={t.openingSource} />
        )}
      </div>
      {sample.source?.origin ? <SourceCredit origin={sample.source.origin} /> : null}
    </section>
  );
}
