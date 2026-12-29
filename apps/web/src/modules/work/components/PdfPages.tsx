"use client";

import { Spinner } from "@heroui/react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";

import { saveFile } from "@/modules/artifacts/api";
import { MIME } from "@/modules/artifacts/model";

/* pdf.js loads only when pages are shown (the reader's own viewer and its lazy chunk). */
const PdfViewer = lazy(() => import("@/modules/knowledge/reader/components/PdfView").then((m) => ({ default: m.PdfViewer })));
const nothing = () => undefined;
const noRefresh = async () => undefined;

/** While the file is made or read. */
export function PdfWait({ text }: { text: string }) {
  return (
    <div className="rp-print__wait" role="status">
      <Spinner size="sm" />
      <span>{text}</span>
    </div>
  );
}

/** An address for a file the page holds, for as long as it is shown. */
export function useBlobUrl(blob: Blob | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

/**
 * A PDF the page holds, in the product's PDF viewer (page in view, zoom, download): a report's print view, a document
 * behind a shared link, a sample's report. The pages scroll with the page's own scroller (`#work-scroll`).
 */
export function PdfPages({ blob, fileKey, name, label, preparing }: { blob: Blob; fileKey: string; name: string; label: string; preparing: string }) {
  const url = useBlobUrl(blob);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    scrollRef.current = document.getElementById("work-scroll");
    setScroller(scrollRef.current);
  }, []);
  const download = useCallback(() => saveFile({ blob, fileName: `${name}.pdf` }), [blob, name]);
  if (!url) return <PdfWait text={preparing} />;
  return (
    <section className="rp-print" aria-label={label}>
      <Suspense fallback={<PdfWait text={preparing} />}>
        <PdfViewer
          key={url}
          fileKey={fileKey}
          representation={{ kind: "PDF", uri: url, mimeType: MIME.pdf, sizeBytes: String(blob.size) }}
          refresh={noRefresh}
          focusHit={-1}
          onMarks={nothing}
          onPages={nothing}
          onDownload={download}
          bar
          scrollRef={scrollRef}
          scroller={scroller}
        />
      </Suspense>
    </section>
  );
}
