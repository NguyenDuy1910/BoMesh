"use client";

import { FilePen, FileText, LayoutTemplate } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { toast } from "@/components/ui";
import { chatText, type ChatText } from "@/i18n/messages/chat";
import { fmtNum } from "@/lib/format";
import { useLang, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { MAX_ATTACHMENTS, useArtifactTemplates, type ComposerAttachments, type ComposerFile } from "@/modules/artifacts";
import { templateIcon } from "@/modules/templates";
import { useStartWork } from "@/modules/work";
import { DocxLayoutError, latestOnly, layoutFromSample, readSampleFile, type LayoutNote, type ReportLayout } from "@/modules/work/docx-layout";

import { AUTO_TYPE, reportRequest, reportTypeTitle, setReportStart, templateExamples, templateOf, useNewChatStart } from "../newChat";
import { ValueChip } from "./ComposerChips";
import { ModeComposer } from "./ModeComposer";

interface Props {
  files: ComposerAttachments;
  /** Documents the address asked for that the person can no longer open. */
  leftOut: number;
  /** The report is being written (its page is open). */
  onCreated: () => void;
  autoFocus?: boolean;
}

/**
 * New chat in Report (authoring contract §6, contract §H): a topic, documents, or the author's own unfinished file,
 * in Ask's composer shape (`ModeComposer`). The Add menu ends with two of Report's own: *Continue from my unfinished
 * file…* — one file, uploaded like any other and marked as the draft (its chip says so); the report goes on from it
 * and never cites it — and *Use my department's sample layout…*, whose file is read here in the browser
 * (`docx-layout.ts`; never uploaded) and shows as a *Layout: <file> ×* chip in the bar; without one the layout is the
 * standard one, said nowhere. The type is the tile chosen under the box (`ReportStarts`), Auto until one is: it shows
 * as a chip with its icon and ×, its outline as one muted line under the bar, its examples under the text. Writing
 * starts at once (`reportRequest`, `useStartWork`) with the template's request lines first: what was chosen shows
 * afterwards on the report.
 */
export function ReportBox({ files, leftOut, onCreated, autoFocus = true }: Props) {
  const tt = useMessages(chatText);
  const t = tt.report;
  const lang = useLang();
  const { id: ws } = useWorkspace();
  const { report } = useNewChatStart();
  const template = templateOf(useArtifactTemplates(ws, "DRAFT").data ?? [], report.type);
  const startWork = useStartWork();
  const draftInput = useRef<HTMLInputElement>(null);
  const sampleInput = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  /* Picking another file while a slower one is still read never lets the earlier result overwrite the later one. */
  const read = useMemo(() => latestOnly(readSampleFile), []);
  const isDraft = (f: ComposerFile) => f.key === report.draftKey || (!!report.draftItem && !!f.item && f.item.split("/").pop() === report.draftItem.split("/").pop());

  /* The file just picked as the draft is the one the composer didn't hold before: it is known by its key from then on. */
  const before = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!before.current) return;
    const added = files.files.find((f) => !before.current!.has(f.key));
    if (!added) return;
    before.current = null;
    setReportStart({ draftKey: added.key, draftItem: null });
  }, [files.files]);

  const pickDraft = (file: File) => {
    // One draft: choosing again replaces it. With no room left the composer says so and nothing is marked.
    const old = files.files.findIndex(isDraft);
    if (old >= 0) files.remove(old);
    if (files.count - (old >= 0 ? 1 : 0) < MAX_ATTACHMENTS) before.current = new Set(files.files.map((f) => f.key));
    files.addFiles([file]);
  };

  const pickSample = async (file: File) => {
    setReading(true);
    try {
      const done = await read(file);
      if (done.stale) return;
      const result = layoutFromSample(done.result);
      setReportStart({ layout: result.layout, sample: { name: file.name, ...result } });
      setReading(false);
    } catch (e) {
      // `readSampleFile` throws nothing else; anything unexpected is a file that could not be read.
      setReading(false);
      toast(t.sampleErrors[e instanceof DocxLayoutError ? e.reason : "not-docx"], { tone: "danger" });
    }
  };

  const chosen = report.type !== AUTO_TYPE;
  const typeTitle = reportTypeTitle(t, report.type, template, lang);
  const TypeIcon = templateIcon(template?.icon, FileText);
  const examples = chosen ? templateExamples(template, lang) : [];
  const chapters = template?.outline?.chapters;
  const outline = chosen && chapters?.min && chapters.max ? tt.templates.outline({ min: chapters.min, max: chapters.max, parts: (template?.outline?.front ?? []).flatMap((p) => tt.templates.parts[p] ?? []).join(", ") }) : null;
  const sample = report.layout ? report.sample : null;
  /* What the sample did not give (and what is used instead) rides on the chip, with the layout in words: the bar stays
     one quiet line; the report's own Layout panel says it all again. */
  const notes = sample?.notes.map((n) => (n.read === null ? t.noteUnread({ field: t.fields[n.field], used: valueText(t, n.field, n.used) }) : t.noteAdjusted({ field: t.fields[n.field], read: valueText(t, n.field, n.read), used: valueText(t, n.field, n.used) }))) ?? [];
  const layoutFacts = report.layout
    ? [t.textLine(report.layout), t.marginsLine(report.layout), t.pageNumberLine({ position: t.pagePosition[report.layout.page_number] }), t.header[report.layout.header], ...notes, sample?.headerText ? t.sampleHeader({ text: sample.headerText }) : "", t.samplePrivacy].filter(Boolean).join("\n")
    : undefined;

  return (
    <>
      <ModeComposer
        files={files}
        documents={t.documents}
        placeholder={t.placeholder}
        needInput={t.needInput}
        chips={
          <>
            {chosen ? <ValueChip icon={TypeIcon} label={typeTitle} onRemove={() => setReportStart({ type: AUTO_TYPE })} removeLabel={t.removeType} /> : null}
            {reading ? (
              <ValueChip busy prefix={t.layoutChip} label={t.readingSample} />
            ) : report.layout ? (
              <ValueChip icon={LayoutTemplate} prefix={t.layoutChip} label={sample?.name ?? t.sampleSummary} title={layoutFacts} onRemove={() => setReportStart({ layout: null, sample: null })} removeLabel={t.removeLayout} />
            ) : null}
          </>
        }
        caption={outline}
        examples={examples}
        primary={t.create}
        leftOut={leftOut}
        autoFocus={autoFocus}
        tagOf={(f) => (isDraft(f) ? t.draftTag : undefined)}
        extraAdd={[
          { id: "draft", label: t.continueFile, icon: FilePen, onAction: () => draftInput.current?.click() },
          { id: "sample", label: t.fromSample, icon: LayoutTemplate, onAction: () => sampleInput.current?.click() },
        ]}
        onStart={async (text, chosen) => {
          await startWork(reportRequest(text, { type: report.type, instructions: template?.instructions, layout: report.layout }, chosen.map((c) => ({ ...c, draft: isDraft(c.file) }))));
          setReportStart({ draftKey: null, draftItem: null });
          onCreated();
        }}
      />
      <input
        ref={draftInput}
        type="file"
        hidden
        aria-label={t.chooseDraft}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) pickDraft(file);
        }}
      />
      <input
        ref={sampleInput}
        type="file"
        accept=".docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        hidden
        aria-label={t.chooseSample}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void pickSample(file);
        }}
      />
    </>
  );
}

/** A value of a layout as the notes say it: a number in the reader's format, a page-number position in words. */
function valueText(t: ChatText["report"], field: LayoutNote["field"], value: string | number): string {
  if (typeof value === "number") return fmtNum(value);
  return field === "page_number" && value in t.pagePosition ? t.pagePosition[value as ReportLayout["page_number"]] : value;
}
