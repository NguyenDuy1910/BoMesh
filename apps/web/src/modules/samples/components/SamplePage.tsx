"use client";

import { Button, buttonVariants, Drawer, Dropdown, Label } from "@heroui/react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { PageChrome } from "@/components/shell/page-chrome";
import { EmptyState, ErrorState, Page, SkeletonRows } from "@/components/ui";
import { ChevronLeftIcon, DownloadIcon, FileTextIcon, MoreIcon, PencilIcon, RetryIcon } from "@/components/ui/icons";
import { samplesText } from "@/i18n/messages/samples";
import { uiText } from "@/i18n/messages/ui";
import { ApiError } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { SharedConversation } from "@/modules/shares/components/SharedConversation";
import { SharedQuiz } from "@/modules/shares/components/SharedQuiz";
import { PdfPages, PdfWait } from "@/modules/work/components/PdfPages";

import type { Sample, SampleCitation } from "../api";
import { useSample, useSampleFile } from "../queries";
import { firstAnswer, markSampleTried } from "../state";
import { useSampleActions } from "../useSampleActions";
import { SampleTag } from "./SampleCards";
import { SourcePane, type SourceFocus } from "./SourcePane";

/** Below this the document leaves the result's side and opens as a bottom sheet (samples.css). */
const BESIDE = 1024;
const NONE: SampleCitation[] = [];

/**
 * `/samples/:sample` (preview `P.sample`): a finished result on the left, the document it was made from on the right, the
 * passage behind the question or citation in focus marked there. Open to anyone; opening it calls no model and stores
 * nothing. "Use my file" is the page's one primary action.
 */
export function SamplePage({ id }: { id: string }) {
  const t = useMessages(samplesText).page;
  const sample = useSample(id);
  const known = !!sample.data;
  useEffect(() => {
    if (known) markSampleTried(id);
  }, [known, id]);
  if (sample.isError) {
    const gone = sample.error instanceof ApiError && sample.error.isNotFound;
    return (
      <Page>
        <PageChrome title={gone ? t.goneTitle : undefined} />
        {gone ? (
          <EmptyState
            icon={FileTextIcon}
            title={t.goneTitle}
            description={t.goneDesc}
            actions={
              <Link href="/samples" className={buttonVariants({ variant: "primary" })}>
                {t.all}
              </Link>
            }
            boxed
          />
        ) : (
          <ErrorState error={sample.error} onRetry={() => sample.refetch()} />
        )}
      </Page>
    );
  }
  return <SampleView key={id} id={id} sample={sample.data} />;
}

function SampleView({ id, sample: s }: { id: string; sample: Sample | undefined }) {
  const t = useMessages(samplesText).page;
  const ui = useMessages(uiText);
  const [sheet, setSheet] = useState(false);
  const quiz = s?.kind === "QUIZ";
  const citations = useMemo(() => (quiz ? (s?.quiz?.questions ?? []).map((q) => q.citation ?? {}) : (s?.answer?.citations ?? s?.report?.citations ?? NONE)), [quiz, s]);
  const [at, setAt] = useState<number | null>(null);
  const shown = quiz ? at : (at ?? (citations.length ? 0 : null));
  const focus = useMemo<SourceFocus>(() => ({ citations, at: shown, onStep: quiz ? undefined : setAt }), [citations, shown, quiz]);

  /** A passage asked for: marked beside the result, or in the sheet where there is no room beside it. */
  const look = useCallback((index: number) => {
    setAt(index);
    if (document.body.clientWidth < BESIDE) setSheet(true);
  }, []);

  return (
    <div className="smp-page">
      <PageChrome title={s?.displayName} hero />
      <header className="smp-head">
        <Link className="smp-back" href="/chat">
          <ChevronLeftIcon className="i i-sm" aria-hidden />
          {t.home}
        </Link>
        <div className="smp-head__title">
          <h1 translate="no">{s?.displayName ?? "\u00a0"}</h1>
          <SampleTag />
        </div>
        {s ? <Actions sample={s} onSource={() => setSheet(true)} /> : <div className="smp-head__acts" aria-hidden />}
      </header>
      <div className="smp-panes">
        {/* The scroller the quiz paper and the PDF pages move (`#work-scroll`). */}
        <div className={`smp-result smp-result--${(s?.kind ?? "answer").toLowerCase()}`} id="work-scroll">
          <div className="smp-result__in">
            {!s ? <SkeletonRows rows={6} /> : quiz ? <Quiz id={id} sample={s} onLook={look} onQuestion={setAt} /> : s.kind === "REPORT" ? <Report id={id} sample={s} /> : <Answer sample={s} onLook={look} />}
          </div>
        </div>
        {s ? <SourcePane sample={s} focus={focus} /> : <section className="smp-source" aria-busy />}
      </div>
      {s ? (
        <Drawer.Backdrop isOpen={sheet} onOpenChange={setSheet}>
          <Drawer.Content placement="bottom" className="popover-sheet smp-source-sheet">
            <Drawer.Dialog aria-label={t.source}>
              <Drawer.CloseTrigger aria-label={ui.close} />
              <Drawer.Body>
                <SourcePane sample={s} focus={focus} />
              </Drawer.Body>
            </Drawer.Dialog>
          </Drawer.Content>
        </Drawer.Backdrop>
      ) : null}
    </div>
  );
}

function Actions({ sample: s, onSource }: { sample: Sample; onSource: () => void }) {
  const t = useMessages(samplesText).page;
  const { withMyFile, makeAgain, editCopy, download, busy } = useSampleActions();
  const report = s.kind === "REPORT";
  const downloads = (["PDF", "DOCX"] as const).map((format) => (
    <Dropdown.Item key={format} id={format} textValue={format === "PDF" ? t.downloadPdf : t.downloadWord} onAction={() => download(s, format)}>
      <DownloadIcon className="i" aria-hidden />
      <Label>{format === "PDF" ? t.downloadPdf : t.downloadWord}</Label>
    </Dropdown.Item>
  ));
  return (
    <div className="smp-head__acts">
      <Button variant="tertiary" className="smp-show-source" onPress={onSource}>
        <FileTextIcon className="i" aria-hidden />
        {t.source}
      </Button>
      {report ? (
        <Dropdown>
          <Button variant="tertiary" className="smp-wide" isPending={busy === "PDF" || busy === "DOCX"}>
            <DownloadIcon className="i" aria-hidden />
            {t.download}
          </Button>
          <Dropdown.Popover placement="bottom end">
            <Dropdown.Menu aria-label={t.download}>{downloads}</Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      ) : null}
      {s.kind === "ANSWER" ? null : (
        <Button variant="tertiary" className="smp-wide" isPending={busy === "edit"} onPress={() => editCopy(s)}>
          {t.edit}
        </Button>
      )}
      <Button variant="tertiary" className="smp-wide" isPending={busy === "again"} onPress={() => makeAgain(s)}>
        {t.again}
      </Button>
      <Button variant="primary" onPress={() => withMyFile(s)}>
        {t.useMyFile}
      </Button>
      {/* Phones: the other ways in one menu. */}
      <Dropdown>
        <Button isIconOnly variant="tertiary" className="smp-narrow" aria-label={t.more} isPending={!!busy}>
          <MoreIcon className="i" aria-hidden />
        </Button>
        <Dropdown.Popover placement="bottom end">
          <Dropdown.Menu aria-label={t.more}>
            <Dropdown.Item id="again" textValue={t.again} onAction={() => makeAgain(s)}>
              <RetryIcon className="i" aria-hidden />
              <Label>{t.again}</Label>
            </Dropdown.Item>
            {s.kind === "ANSWER" ? null : (
              <Dropdown.Item id="edit" textValue={t.edit} onAction={() => editCopy(s)}>
                <PencilIcon className="i" aria-hidden />
                <Label>{t.edit}</Label>
              </Dropdown.Item>
            )}
            {report ? downloads : null}
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
    </div>
  );
}

/**
 * The sample quiz as Practice (`SharedQuiz`: graded here, nothing sent or kept), going on from the question answered on its
 * card. A passage is marked only once its question is answered: before that it would give the answer away.
 */
function Quiz({ id, sample, onLook, onQuestion }: { id: string; sample: Sample; onLook: (index: number) => void; onQuestion: (index: number | null) => void }) {
  const quiz = useMemo(() => ({ questions: (sample.quiz?.questions ?? []).map(({ citation, ...q }) => ({ ...q, sourceDisplayName: citation?.location })) }), [sample]);
  const [first] = useState(() => firstAnswer(id));
  return (
    <SharedQuiz
      quiz={quiz}
      first={first}
      onShow={(number, graded) => onQuestion(graded ? number - 1 : null)}
      onSource={(number) => onLook(number - 1)}
      onScore={(right, total) => markSampleTried(id, { right, total })}
    />
  );
}

/** The question asked and its answer; a marker, and a source under it, points into the document. */
function Answer({ sample: s, onLook }: { sample: Sample; onLook: (index: number) => void }) {
  const citations = s.answer?.citations ?? NONE;
  const messages = useMemo(
    () => [
      { role: "USER" as const, text: s.preview?.prompt || s.prompt, files: s.source?.displayName ? [s.source.displayName] : [] },
      { role: "ASSISTANT" as const, text: s.answer?.text, sources: (s.answer?.citations ?? []).map((c) => ({ number: c.number, displayName: c.location })) },
    ],
    [s],
  );
  const latest = useRef({ citations, onLook });
  latest.current = { citations, onLook };
  const onCite = useCallback((n: number) => {
    const index = latest.current.citations.findIndex((c) => c.number === n);
    if (index >= 0) latest.current.onLook(index);
  }, []);
  return <SharedConversation messages={messages} onCite={onCite} />;
}

/** The report's own pages. */
function Report({ id, sample }: { id: string; sample: Sample }) {
  const t = useMessages(samplesText).page;
  const file = useSampleFile(id, "REPORT_PDF");
  if (file.isError) return <ErrorState error={file.error} onRetry={() => file.refetch()} compact />;
  if (!file.data) return <PdfWait text={t.openingReport} />;
  return <PdfPages blob={file.data} fileKey={`${id}:report`} name={sample.displayName ?? t.report} label={t.report} preparing={t.openingReport} />;
}
