"use client";

import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState, type DragEvent, type ReactNode } from "react";

import { Callout, EmptyState, ErrorState, FileIcon, LinkButton, SkeletonRows, StatusChip, toast } from "@/components/ui";
import { AlertCircleIcon, ArrowLeftIcon, BotIcon, CheckCircleIcon, DownloadIcon, TableIcon, UploadIcon } from "@/components/ui/icons";
import { taxonomyText } from "@/i18n/messages/taxonomy";
import { ApiError, errorMessage, fieldMessage } from "@/lib/api/client";
import { fmtNum, fmtSize, plural } from "@/lib/format";
import { textOf, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { readXlsx } from "@/lib/xlsx";
import type { ConceptScheme } from "@/modules/knowledge/api";
import { KnowledgeModal } from "@/modules/knowledge/components/KnowledgeModal";
import { conceptLabel, resourceKey, schemeLabel, topConcepts, type Taxonomy } from "@/modules/knowledge/taxonomy";

import { COLUMNS, parseSheet, planSheet, readSheet, templateRows, type ConceptSheet, type ImportBatch, type SkippedRow } from "../../conceptSheet";
import { useInvalidateTaxonomy } from "../../queries";
import { importConcepts, type ImportConceptsResult } from "../../taxonomyApi";
import { saveCsv } from "../shared";
import { DOT } from "./parts";

/** Reads a picked file: CSV/TSV as text, .xlsx through the workbook reader. */
async function readFile(f: File): Promise<ConceptSheet | { error: string }> {
  const tx = textOf(taxonomyText);
  const ext = (f.name.split(".").pop() ?? "").toLowerCase();
  if (ext === "xls") return { error: tx.importer.saveAsXlsx };
  if (ext === "xlsx") {
    try {
      return readSheet(await readXlsx(await f.arrayBuffer()));
    } catch {
      return { error: tx.importer.excelUnreadable };
    }
  }
  if (!["csv", "tsv", "txt"].includes(ext)) return { error: tx.importer.pickFile };
  return parseSheet(await f.text());
}

interface Checked {
  /** Per scheme: the rows that pass and what importing them does. */
  results: { batch: ImportBatch; result: ImportConceptsResult }[];
  /** The file's skipped rows: ours, then the ones the server refused (`rows[i].field`). */
  skipped: SkippedRow[];
}

/**
 * Each scheme's rows checked by the server (`validateOnly`). A bad row fails the whole request with a violation per field
 * (`rows[3].broader`): those rows are skipped (with the server's reason) and the rest checked again, so one mistake
 * never blocks a file.
 */
async function checkBatches(batches: readonly ImportBatch[]): Promise<Checked> {
  const skipped: SkippedRow[] = [];
  const results: Checked["results"] = [];
  for (const original of batches) {
    let batch = original;
    for (let attempt = 0; ; attempt++) {
      if (!batch.rows.length) break;
      try {
        results.push({ batch, result: await importConcepts(batch.scheme.name ?? "", { rows: batch.rows, validateOnly: true }) });
        break;
      } catch (error) {
        const bad = new Map<number, string>();
        if (error instanceof ApiError)
          for (const v of error.fieldViolations) {
            const m = /^rows\[(\d+)\]/.exec(v.field);
            if (m && !bad.has(Number(m[1]))) bad.set(Number(m[1]), fieldMessage(v.description));
          }
        if (!bad.size || attempt >= 4) throw error;
        for (const [i, reason] of bad) skipped.push({ line: batch.lines[i], label: batch.rows[i]?.notation ?? "", reason });
        batch = { scheme: batch.scheme, rows: batch.rows.filter((_, i) => !bad.has(i)), lines: batch.lines.filter((_, i) => !bad.has(i)) };
      }
    }
  }
  return { results, skipped };
}

const changeCount = (c: Checked) => c.results.reduce((n, r) => n + (r.result.created?.length ?? 0) + (r.result.updated?.length ?? 0), 0);

/**
 * Import CSV (preview `M['tx-import']`): one dialog, two steps — choose a CSV or Excel file (drop zone, Download
 * template) → Check the changes the server reports (`validateOnly`: rows skipped with why, New drafts, Updated,
 * unchanged) → Import n changes into the working copy (one transaction per scheme). Classification uses them once each
 * scheme is published.
 */
export function ImportDialog({ taxonomy: t, scheme, onClose }: { taxonomy: Taxonomy; scheme: ConceptScheme; onClose: () => void }) {
  const tx = useMessages(taxonomyText);
  const { id: ws } = useWorkspace();
  const refresh = useInvalidateTaxonomy();
  const [file, setFile] = useState<{ key: number; name: string; size: number; sheet: ConceptSheet } | null>(null);
  const [err, setErr] = useState("");
  const [drag, setDrag] = useState(false);
  const [applying, setApplying] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const picks = useRef(0);
  const plan = file ? planSheet(file.sheet, t, scheme) : null;

  const check = useQuery({
    queryKey: [ws, "taxonomy", "import", file?.key],
    enabled: !!plan,
    queryFn: () => checkBatches(plan!.batches),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  const read = (f: File) => {
    setErr("");
    void readFile(f).then((parsed) => {
      if ("error" in parsed) setErr(parsed.error);
      else setFile({ key: ++picks.current, name: f.name, size: f.size, sheet: parsed });
    });
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    const f = e.dataTransfer.files?.[0];
    if (f) read(f);
  };
  const template = () => saveCsv("classification-template.csv", templateRows(t, topConcepts(t, scheme.name ?? "")[0]?.name));

  if (!file || !plan) {
    return (
      <KnowledgeModal
        isOpen
        onClose={onClose}
        size="md"
        icon={UploadIcon}
        title={tx.importer.title}
        description={tx.importer.desc}
        footerStart={<span className="t-xs muted">{tx.importer.nothingYet}</span>}
        footer={
          <Button variant="ghost" onPress={onClose}>
            {tx.common.cancel}
          </Button>
        }
      >
        <button
          type="button"
          className={`ctb-drop${drag ? " is-drag" : ""}`}
          aria-describedby="tx-drop-hint"
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
        >
          <span className="ctb-drop__icon">
            <TableIcon className="i i-lg" aria-hidden />
          </span>
          <span className="medium">
            {tx.importer.drop} <span className="text-accent">{tx.importer.browse}</span>
          </span>
          <span className="description" id="tx-drop-hint">
            {tx.importer.formats({ columns: COLUMNS.join(", ") })}
          </span>
        </button>
        <input
          ref={input}
          type="file"
          hidden
          accept=".csv,.tsv,.txt,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) read(f);
            e.target.value = "";
          }}
        />
        {err ? (
          <div className="field-error mt-8" role="alert">
            <AlertCircleIcon className="i" aria-hidden />
            <span>{err}</span>
          </div>
        ) : null}
        <div className="ctb-samples">
          <span className="grow" />
          <LinkButton icon={DownloadIcon} onPress={template}>
            {tx.importer.template}
          </LinkButton>
        </div>
      </KnowledgeModal>
    );
  }

  const x = check.data;
  const total = x ? changeCount(x) : 0;
  const skipped = [...plan.skipped, ...(x?.skipped ?? [])].sort((a, b) => a.line - b.line);
  const unchanged = x?.results.reduce((n, r) => n + (r.result.unchangedCount ?? 0), 0) ?? 0;
  const back = () => setFile(null);
  /** A created or updated concept: its name in the file (new ones aren't in the taxonomy yet), and its scheme. */
  const nameOf = (r: Checked["results"][number], concept: string) => {
    const row = r.batch.rows.find((x) => x.notation === resourceKey(concept));
    return t.byName.has(concept) ? conceptLabel(t, concept) : row?.prefVi || row?.prefEn || resourceKey(concept);
  };
  const lines = (kind: "created" | "updated") =>
    (x?.results ?? []).flatMap((r) =>
      (r.result[kind] ?? []).map((c) => (
        <li key={c} className="tx-change">
          <span className="medium truncate" translate="no">
            {nameOf(r, c)}
          </span>
          <span className="muted truncate" translate="no">
            {schemeLabel(r.batch.scheme)}
          </span>
        </li>
      )),
    );
  const list = (title: string, tone: "success" | "accent", items: readonly ReactNode[], limit = 8) =>
    items.length ? (
      <section className="tx-changes">
        <h3 className="tx-changes__title">
          <StatusChip label={fmtNum(items.length)} size="sm" tone={tone} dot={false} />
          <span>{title}</span>
        </h3>
        <ul className="tx-changes__list">
          {items.slice(0, limit)}
          {items.length > limit ? <li className="tx-change muted">{tx.common.more(fmtNum(items.length - limit))}</li> : null}
        </ul>
      </section>
    ) : null;

  async function apply() {
    if (!x) return;
    setApplying(true);
    try {
      let n = 0;
      for (const r of x.results) {
        const done = await importConcepts(r.batch.scheme.name ?? "", { rows: r.batch.rows });
        n += (done.created?.length ?? 0) + (done.updated?.length ?? 0);
      }
      refresh();
      onClose();
      toast(tx.importer.imported(n));
    } catch (error) {
      setApplying(false);
      refresh();
      toast(errorMessage(error), { tone: "danger" });
      void check.refetch();
    }
  }

  let body: ReactNode;
  if (check.isError) body = <ErrorState title={tx.importer.checkFailed} error={check.error} onRetry={() => void check.refetch()} boxed={false} compact />;
  else if (!x && plan.batches.length) body = <SkeletonRows rows={4} />;
  else {
    body = (
      <>
        {skipped.length ? (
          <Callout
            tone="warning"
            title={tx.importer.skipped(skipped.length)}
            description={
              <ul className="tx-issues">
                {skipped.map((s, i) => (
                  <li key={`${s.line}-${i}`}>
                    <span className="tx-issues__row">{tx.importer.row(s.line)}</span>
                    {s.label ? (
                      <>
                        <span translate="no">{s.label}</span>
                        {DOT}
                      </>
                    ) : null}
                    <span>{s.reason}</span>
                  </li>
                ))}
              </ul>
            }
          />
        ) : null}
        {!total ? <EmptyState icon={CheckCircleIcon} tone="success" title={tx.importer.noChanges} description={tx.importer.noChangesDesc} compact /> : null}
        {list(tx.importer.newDrafts, "success", lines("created"))}
        {list(tx.importer.updated, "accent", lines("updated"))}
        {total ? (
          <div className="tx-impact">
            <BotIcon className="i i-sm" aria-hidden />
            <ul>
              <li>{tx.importer.impact}</li>
            </ul>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      guard={applying}
      size="lg"
      icon={UploadIcon}
      title={tx.importer.checkTitle}
      description={unchanged ? tx.importer.unchanged(unchanged) : tx.importer.importingInto({ scheme: schemeLabel(scheme) })}
      footerStart={
        <Button variant="ghost" onPress={back} isDisabled={applying}>
          <ArrowLeftIcon className="i" aria-hidden />
          {tx.importer.back}
        </Button>
      }
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={applying}>
            {tx.common.cancel}
          </Button>
          {(x || !plan.batches.length) && !total ? (
            <Button variant="primary" onPress={onClose}>
              {tx.common.close}
            </Button>
          ) : (
            <Button variant="primary" onPress={() => void apply()} isPending={applying} isDisabled={!x || check.isFetching}>
              {applying ? null : <UploadIcon className="i" aria-hidden />}
              {x ? tx.importer.importN(total) : tx.importer.import}
            </Button>
          )}
        </>
      }
    >
      <div className="stack gap-16">
        <div className="tx-file">
          <FileIcon name={file.name} size="sm" />
          <div className="grow tx-min">
            <div className="medium truncate" translate="no">
              {file.name}
            </div>
            <div className="t-xs muted">{`${plural(file.sheet.rows.length, "row")} · ${fmtSize(file.size)}`}</div>
          </div>
          <Button variant="ghost" size="sm" onPress={back} isDisabled={applying}>
            {tx.importer.otherFile}
          </Button>
        </div>
        {body}
      </div>
    </KnowledgeModal>
  );
}
