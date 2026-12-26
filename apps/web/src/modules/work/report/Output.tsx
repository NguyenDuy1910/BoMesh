"use client";

import { Button, Checkbox, Modal, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Download, RotateCcw, TriangleAlert } from "lucide-react";
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Callout, ChoiceGroup, LinkButton } from "@/components/ui";
import { uiText } from "@/i18n/messages/ui";
import { errorMessage, resourceId } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { exportArtifact, saveFile } from "@/modules/artifacts/api";
import { MIME } from "@/modules/artifacts/model";
import { artifactKeys } from "@/modules/artifacts/queries";

import { useLayout, useReview, useSaved, useTools, useUi } from "./context";
import { defaultAiStatement, placesToFill, setHeaderText } from "./model";
import { AutoTextArea, useBuffered } from "./parts";
import { revisionNumber } from "./save";

/* pdf.js loads only when the print view opens (the reader's own viewer and its lazy chunk). */
const PdfViewer = lazy(() => import("@/modules/knowledge/reader/components/PdfView").then((m) => ({ default: m.PdfViewer })));
const nothing = () => undefined;
const noRefresh = async () => undefined;

/**
 * Print view: the exported PDF of the current revision in the product's PDF viewer. It is the real file (pages,
 * numbers, contents), never a simulation; what is typed is saved first, and the file is kept per revision.
 */
export const PrintView = memo(function PrintView() {
  const { t, doc, setUi } = useTools();
  const { artifact, revision } = useSaved();
  const { id } = useWorkspace();
  const key = resourceId(artifact.name);
  // Pending typing is saved before the file is asked for, so the pages show what is on screen.
  const [saved, setSaved] = useState<boolean | null>(null);
  const flush = doc.flush;
  const close = doc.close;
  useEffect(() => {
    let on = true;
    close();
    void flush().then((ok) => on && setSaved(ok));
    return () => {
      on = false;
    };
  }, [flush, close]);
  const pdf = useQuery({
    queryKey: [...artifactKeys.one(id, key), "print", revision],
    queryFn: async () => (await exportArtifact(id, key, MIME.pdf, { revision: String(revisionNumber(revision)), fallbackName: artifact.displayName ?? "report" })).blob,
    enabled: saved === true && !!revision,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: false,
  });
  const url = useMemo(() => (pdf.data ? URL.createObjectURL(pdf.data) : null), [pdf.data]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    scrollRef.current = document.getElementById("work-scroll");
    setScroller(scrollRef.current);
  }, []);
  const download = useCallback(() => {
    if (pdf.data) saveFile({ blob: pdf.data, fileName: `${artifact.displayName ?? "report"}.pdf` });
  }, [pdf.data, artifact.displayName]);

  const back = (
    <Button variant="secondary" onPress={() => setUi({ view: "write" })}>
      <ArrowLeft className="i" aria-hidden />
      {t.print.back}
    </Button>
  );
  if (saved === false)
    return <Callout tone="danger" title={t.print.failedTitle} description={doc.error() ?? t.save.saveFirst} actions={back} />;
  if (pdf.isError)
    return (
      <Callout
        tone="danger"
        title={t.print.failedTitle}
        description={errorMessage(pdf.error)}
        actions={
          <>
            <Button variant="primary" onPress={() => void pdf.refetch()}>
              <RotateCcw className="i" aria-hidden />
              {t.print.retry}
            </Button>
            {back}
          </>
        }
      />
    );
  if (!url || !pdf.data)
    return (
      <div className="rp-print__wait" role="status">
        <Spinner size="sm" />
        <span>{t.print.preparing}</span>
      </div>
    );
  return (
    <section className="rp-print" aria-label={t.print.label}>
      <Suspense
        fallback={
          <div className="rp-print__wait" role="status">
            <Spinner size="sm" />
            <span>{t.print.preparing}</span>
          </div>
        }
      >
        <PdfViewer
          key={url}
          fileKey={`${key}:print:${revision}`}
          representation={{ kind: "PDF", uri: url, mimeType: MIME.pdf, sizeBytes: String(pdf.data.size) }}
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
});

type Format = "word" | "pdf";

/**
 * Download: Word or PDF of the current revision. It says how many places still need the person (never blocking), and
 * offers a statement on AI use — ordinary text of the report (`ai_statement`), off until turned on.
 */
export const DownloadDialog = memo(function DownloadDialog() {
  const { t, doc, setUi } = useTools();
  const ui = useUi();
  const { checks } = useReview();
  const { report, canEdit } = useLayout();
  const { artifact } = useSaved();
  const d = t.downloadDialog;
  const common = useMessages(uiText);
  const { id } = useWorkspace();
  const [format, setFormat] = useState<Format>("word");
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState("");
  const stored = report.header.ai_statement ?? "";
  const [statement, changeStatement] = useBuffered(
    stored,
    (text) => text.replace(/\r\n?/g, "\n").trim(),
    (text) => doc.edit((r) => setHeaderText(r, "ai_statement", text)),
  );
  // Turned on with nothing typed yet, the field stays open; the stored text decides what is printed.
  const [on, setOn] = useState(!!stored.trim());
  useEffect(() => {
    if (!ui.download) return;
    setOn(!!stored.trim());
    setProblem("");
    // Reads the stored statement when the dialog opens, not on every keystroke in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui.download]);
  const gaps = placesToFill(checks);
  const toggle = (next: boolean) => {
    setOn(next);
    changeStatement(next ? defaultAiStatement(report.header.language) : "");
  };
  const download = async () => {
    setWorking(true);
    setProblem("");
    try {
      doc.close();
      if (canEdit && !(await doc.flush())) return setProblem(doc.error() ?? t.save.saveFirst);
      saveFile(await exportArtifact(id, resourceId(artifact.name), format === "word" ? MIME.docx : MIME.pdf, { fallbackName: artifact.displayName || "report" }));
      setUi({ download: false });
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setWorking(false);
    }
  };
  return (
    <Modal.Backdrop isOpen={ui.download} onOpenChange={(open) => !open && setUi({ download: false })}>
      <Modal.Container placement="auto" scroll="inside">
        <Modal.Dialog className="rp-download">
          <Modal.CloseTrigger aria-label={common.close} />
          <Modal.Header>
            <Modal.Heading>{d.title}</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            {gaps ? (
              <Callout
                tone="warning"
                description={d.gaps(gaps)}
                actions={
                  <LinkButton size="sm" onPress={() => setUi({ download: false, view: "write", tab: "check", drawer: "panel" })}>
                    {d.seeGaps}
                  </LinkButton>
                }
              />
            ) : null}
            <ChoiceGroup<Format>
              label={d.format}
              value={format}
              onChange={setFormat}
              options={[
                { value: "word", title: d.word, description: d.wordText },
                { value: "pdf", title: d.pdf, description: d.pdfText },
              ]}
            />
            {canEdit ? (
              <div className="rp-download__ai">
                <Checkbox isSelected={on} onChange={toggle}>
                  <Checkbox.Content>
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <span className="checkbox__label">
                      <span className="medium">{d.ai}</span>
                      <span className="description">{d.aiText}</span>
                    </span>
                  </Checkbox.Content>
                </Checkbox>
                {on ? <AutoTextArea className="textarea" aria-label={d.aiLabel} value={statement} translate="no" rows={3} onText={changeStatement} /> : null}
              </div>
            ) : null}
            {problem ? (
              <p className="field-error" role="alert">
                <TriangleAlert className="i" aria-hidden />
                <span>
                  {d.failed}: {problem}
                </span>
              </p>
            ) : null}
          </Modal.Body>
          <Modal.Footer>
            <Button slot="close" variant="ghost">
              {d.close}
            </Button>
            <Button variant="primary" onPress={() => void download()} isPending={working}>
              <Download className="i" aria-hidden />
              {working ? d.preparing : format === "word" ? d.downloadWord : d.downloadPdf}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
});
