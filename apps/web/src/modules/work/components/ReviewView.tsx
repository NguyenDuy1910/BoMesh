"use client";

import { Button, Checkbox, Dropdown, FieldError, Input, Label, Modal, Separator, Skeleton, Spinner, TextField } from "@heroui/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type Key } from "react";

import { Callout, EmptyState, FileIcon, IconButton, SearchInput, toast } from "@/components/ui";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  BotIcon,
  ChevronDownIcon,
  CopyIcon,
  FileTextIcon,
  MoreIcon,
  PencilIcon,
  PlusIcon,
  RetryIcon,
  TableIcon,
  TrashIcon,
  XIcon,
} from "@/components/ui/icons";
import { workText } from "@/i18n/messages/work";
import { errorMessage, resourceId } from "@/lib/api/client";
import { rel } from "@/lib/format";
import { textOf, useMessages } from "@/lib/i18n";
import { highlightPage, locationLabel, referenceOf } from "@/modules/knowledge/content/reference";
import { readerHref } from "@/modules/knowledge/reader/links";

import { useStartWork } from "../actions";
import {
  cellOf,
  criteriaFor,
  draftTypeLabel,
  entryKey,
  generationInstructions,
  MAX_REVIEW_SOURCES,
  optionDoc,
  optionOf,
  reviewGenerating,
  suggestionsFor,
  type Artifact,
  type Citation,
  type ReviewCell,
  type ReviewEntry,
} from "../model";
import { useDocs } from "../queries";
import type { WorkPanel, WorkViewProps } from "./WorkItemPage";
import { WorkMarkdown } from "./WorkMarkdown";

type CellKey = { option: string; criterion: string };

/** The Reader at the cited blocks (the document's start when the citation can't be opened at them). */
const citationHref = (c: Citation) => readerHref({ item: c.item ?? "", reference: referenceOf(c) ?? undefined });

/** "“quote” — Name · location" (preview Copy citation). */
function citationText(c: Citation): string {
  const where = [c.displayName || textOf(workText).review.document, locationLabel(c)].filter(Boolean).join(" · ");
  return c.quote ? `“${c.quote}” — ${where}` : where;
}

const entries = (a: Artifact) => ({ options: a.evidenceReview?.options ?? [], criteria: a.evidenceReview?.criteria ?? [] });

/** Matrix edits: every change patches options/criteria, then regenerates the new cells. */
function useMatrix({ artifact: a, actions }: WorkViewProps) {
  const t = useMessages(workText).review;
  const { options, criteria } = entries(a);
  const save = (next: { options?: ReviewEntry[]; criteria?: ReviewEntry[] }) =>
    actions.patch(
      { evidenceReview: { options: next.options ?? options, criteria: next.criteria ?? criteria } },
      [next.options ? "evidenceReview.options" : "", next.criteria ? "evidenceReview.criteria" : ""].filter(Boolean),
    );
  const fill = (cells: CellKey[]) => actions.revise({ cells }, { failure: t.fillFailed });

  /** Adds rows; each fills in as it is read. Undo takes them all out again. */
  const addOptions = async (added: ReviewEntry[], { quiet = false }: { quiet?: boolean } = {}) => {
    const keys = new Set(added.map((e) => e.key));
    try {
      const next = await save({ options: [...entries(a).options.filter((o) => !keys.has(o.key)), ...added] });
      const crit = next.evidenceReview?.criteria ?? criteria;
      if (!quiet) toast(added.length === 1 ? t.added({ name: added[0].displayName }) : t.addedSources(added.length), { undo: () => void removeOptions([...keys]) });
      await fill(added.flatMap((o) => crit.map((c) => ({ option: o.key, criterion: c.key }))));
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    }
  };
  /** Silent removal (Undo of an add). */
  const removeOptions = async (keys: string[]) => {
    await save({ options: entries(a).options.filter((o) => !keys.includes(o.key)) }).catch((e) => toast(errorMessage(e), { tone: "danger" }));
  };
  const removeOption = async (key: string) => {
    const entry = options.find((o) => o.key === key);
    if (!entry) return;
    if (options.length === 1) {
      toast(t.needSource, { tone: "danger" });
      return;
    }
    try {
      await save({ options: options.filter((o) => o.key !== key) });
      toast(t.removed({ name: entry.displayName }), { undo: () => void addOptions([entry], { quiet: true }) });
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    }
  };
  const addCriterion = async (label: string, { quiet = false, at }: { quiet?: boolean; at?: number } = {}) => {
    const entry = { key: entryKey(label, criteria.map((c) => c.key)), displayName: label };
    const list = [...criteria];
    list.splice(at ?? list.length, 0, entry);
    try {
      const next = await save({ criteria: list });
      const opts = next.evidenceReview?.options ?? options;
      const ok = await fill(opts.map((o) => ({ option: o.key, criterion: entry.key })));
      if (quiet || !ok) return;
      toast(t.added({ name: label }), { undo: () => void removeCriterion(entry.key, { quiet: true }) });
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    }
  };
  const removeCriterion = async (key: string, { quiet = false }: { quiet?: boolean } = {}) => {
    const i = criteria.findIndex((c) => c.key === key);
    if (i < 0) return;
    if (criteria.length === 1) {
      toast(t.needCriterion, { tone: "danger" });
      return;
    }
    const entry = criteria[i];
    try {
      await save({ criteria: criteria.filter((c) => c.key !== key) });
      if (!quiet) toast(t.removed({ name: entry.displayName }), { undo: () => void addCriterion(entry.displayName ?? entry.key, { quiet: true, at: i }) });
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    }
  };
  const moveCriterion = async (key: string, by: -1 | 1) => {
    const i = criteria.findIndex((c) => c.key === key);
    const j = i + by;
    if (i < 0 || j < 0 || j >= criteria.length) return;
    const list = [...criteria];
    [list[i], list[j]] = [list[j], list[i]];
    await save({ criteria: list }).catch((e) => toast(errorMessage(e), { tone: "danger" }));
  };
  return { addOptions, removeOption, addCriterion, removeCriterion, moveCriterion, fill };
}

/* ═══════════════ Header actions ═══════════════ */

/** Draft from this review (preview `rvActions`); CSV sits with the other downloads in ⋯. */
export function ReviewActions({ artifact: a, canEdit, space }: WorkViewProps) {
  const t = useMessages(workText).review;
  const generate = useStartWork();
  const [busy, setBusy] = useState(false);
  const { options, criteria } = entries(a);
  if (!options.length || !(canEdit || !space || !!space.callerRole)) return null;
  const draft = async () => {
    /* A decision record when the review has architecture decisions as context, else an evidence summary. */
    const adr = options.some((o) => /^ADR-\d+/i.test(o.displayName ?? ""));
    const type = adr ? "decision" : "litreview";
    const findings = (a.evidenceReview?.cells ?? [])
      .filter((c) => c.summary && (c.state === "SUPPORTED" || c.state === "PARTIAL"))
      .map((c) => `- ${options.find((o) => o.key === c.option)?.displayName} / ${criteria.find((x) => x.key === c.criterion)?.displayName}: ${c.summary}`);
    const extra = [
      `Build on this evidence review (“${a.displayName}”), comparing ${options.map((o) => o.displayName).join(", ")} on ${criteria.map((c) => c.displayName).join(", ")}.`,
      findings.length ? `Findings:\n${findings.join("\n")}` : "",
      a.evidenceReview?.synthesis ? `Synthesis:\n${a.evidenceReview.synthesis}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    setBusy(true);
    try {
      await generate({
        kind: "DRAFT",
        workflow: "DRAFT",
        title: `${draftTypeLabel(type)} — ${(a.displayName ?? "").replace(/\s*[—–-]\s*(evidence review|evidence matrix|evaluation)$/i, "")}`,
        space: a.space,
        sources: a.sourceItems ?? [],
        instructions: generationInstructions("DRAFT", { type, tone: "formal", length: "medium" }, { extra }),
      });
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button variant="primary" onPress={() => void draft()} isPending={busy}>
      <PencilIcon className="i" aria-hidden />
      {t.draftFromReview}
    </Button>
  );
}

/* ═══════════════ Body ═══════════════ */

const isSel = (panel: WorkPanel | null, option: string, criterion: string) => panel?.kind === "cell" && panel.option === option && panel.criterion === criterion;

export function ReviewView(props: WorkViewProps) {
  const { artifact: a, canEdit, space, panel, setPanel } = props;
  const matrix = useMatrix(props);
  const t = useMessages(workText).review;
  const scroller = useRef<HTMLDivElement>(null);
  const [addPapers, setAddPapers] = useState(false);
  const [addCrit, setAddCrit] = useState(false);
  const [synthOpen, setSynthOpen] = useState(false);
  const { options, criteria } = entries(a);
  const r = a.evidenceReview;
  const busy = a.state === "GENERATING" || reviewGenerating(a);
  /** The synthesis skeleton shows while Synthesize runs (not while new cells fill). */
  const [synthBusy, setSynthBusy] = useState(false);
  const empty = !options.length || !criteria.length;
  const open = (option: string, criterion: string) => setPanel({ kind: "cell", option, criterion });

  const synthesize = () => {
    const failed = (r?.cells ?? []).filter((c) => c.state === "FAILED").map((c) => ({ option: c.option ?? "", criterion: c.criterion ?? "" }));
    setSynthBusy(true);
    void props.actions
      .revise({ cells: failed }, { failure: t.synthFailed })
      .then((ok) => ok && toast(t.synthReady))
      .finally(() => setSynthBusy(false));
  };
  const addCriterion = (label: string) => {
    void matrix.addCriterion(label);
    requestAnimationFrame(() => scroller.current?.scrollTo({ left: scroller.current.scrollWidth, behavior: "smooth" }));
  };
  const rowMenu = (o: ReviewEntry) =>
    canEdit ? (
      <RowMenu
        label={o.displayName ?? o.key}
        doc={optionDoc(a, o.key)}
        isDisabled={busy}
        onReread={() => void matrix.fill(criteria.map((c) => ({ option: o.key, criterion: c.key }))).then((ok) => ok && toast(t.rowRefreshed))}
        onRemove={() => void matrix.removeOption(o.key)}
      />
    ) : null;
  const paperTitle = (o: ReviewEntry) => {
    const doc = optionDoc(a, o.key);
    return doc ? (
      <Link className="rv-paper__title clamp-2" href={`/doc/${resourceId(doc)}`} title={o.displayName} translate="no">
        {o.displayName}
      </Link>
    ) : (
      <span className="rv-paper__title clamp-2" translate="no">
        {o.displayName}
      </span>
    );
  };

  return (
    <div className="rv">
      {synthBusy ? (
        <div className="card rv-synth" aria-busy="true">
          <div className="row gap-8 muted t-sm">
            <Spinner size="sm" />
            {t.readingAll}
          </div>
          <div className="rv-synth__grid">
            {[0, 1, 2].map((i) => (
              <div key={i} className="stack gap-8">
                <Skeleton className="skeleton--line" style={{ width: "40%" }} />
                <Skeleton className="skeleton--line" />
                <Skeleton className="skeleton--line" style={{ width: "80%" }} />
                <Skeleton className="skeleton--line" style={{ width: "65%" }} />
              </div>
            ))}
          </div>
        </div>
      ) : r?.synthesis ? (
        <section className={`card rv-synth${synthOpen ? " is-open" : ""}`} aria-label={t.synthesis}>
          <div className="card__header">
            <span className="item-icon item-icon--accent" aria-hidden>
              <BotIcon className="i" />
            </span>
            <div className="grow">
              <h2 className="card__title">{t.synthesis}</h2>
              <p className="card__description">{t.synthFrom({ papers: options.length, when: rel(a.updateTime) })}</p>
            </div>
            <div className="row gap-4 none">
              {canEdit ? (
                <Button size="sm" variant="tertiary" onPress={synthesize} isDisabled={busy}>
                  <RetryIcon className="i" aria-hidden />
                  {t.update}
                </Button>
              ) : null}
              {/* On phones the synthesis folds into one line so the comparison stays on the first screen. */}
              <button type="button" className="rv-synth__toggle" aria-expanded={synthOpen} onClick={() => setSynthOpen(!synthOpen)}>
                <ChevronDownIcon className="i disclosure__chevron" aria-hidden />
                <span className="sr-only">{t.showSynthesis}</span>
              </button>
            </div>
          </div>
          <WorkMarkdown text={r.synthesis} className="rv-synth__text prose" />
        </section>
      ) : r?.synthesisAvailable === false ? (
        <Callout title={t.synthHiddenTitle} description={t.synthHiddenText} />
      ) : null}

      {empty ? null : (
        <div className="rv-bar">
          <span className="t-sm muted rv-bar__hint">{t.hint}</span>
          <span className="row gap-8">
            {canEdit ? (
              <Button size="sm" variant="ghost" onPress={() => setAddCrit(true)} isDisabled={busy}>
                <PlusIcon className="i" aria-hidden />
                {t.addCriterion}
              </Button>
            ) : null}
            {canEdit && !r?.synthesis && !synthBusy ? (
              <Button size="sm" variant="secondary" onPress={synthesize} isDisabled={busy}>
                <BotIcon className="i" aria-hidden />
                {t.synthesize}
              </Button>
            ) : null}
          </span>
        </div>
      )}

      {!empty ? (
        <>
          <div className="table-root rv-matrix">
            <div className="table__scroll rv-matrix__scroll" ref={scroller} tabIndex={0} role="region" aria-label={a.displayName ?? t.matrixFallback}>
              <table className="table__content rv-table">
                <thead className="table__head">
                  <tr>
                    <th className="table__column rv-col rv-col--paper" scope="col">
                      {t.sourceColumn}
                    </th>
                    {criteria.map((c, i) => (
                      <th key={c.key} className="table__column rv-col" scope="col">
                        <span className="rv-col__inner">
                          <span className="truncate" translate="no">
                            {c.displayName}
                          </span>
                          {canEdit ? (
                            <ColumnMenu
                              label={c.displayName ?? c.key}
                              first={i === 0}
                              last={i === criteria.length - 1}
                              isDisabled={busy}
                              onMove={(by) => void matrix.moveCriterion(c.key, by)}
                              onRemove={() => void matrix.removeCriterion(c.key)}
                            />
                          ) : null}
                        </span>
                      </th>
                    ))}
                    {canEdit ? (
                      <th className="table__column rv-col--add" scope="col">
                        <IconButton icon={PlusIcon} tip={t.addCriterion} size="sm" onPress={() => setAddCrit(true)} isDisabled={busy} />
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="table__body">
                  {options.map((o) => (
                    <tr key={o.key} className="table__row">
                      <th className="table__cell rv-paper" scope="row">
                        <div className="rv-paper__inner">
                          <div className="grow" style={{ minWidth: 0 }}>
                            {paperTitle(o)}
                            {o.description ? <div className="t-xs muted truncate">{o.description}</div> : null}
                          </div>
                          {rowMenu(o)}
                        </div>
                      </th>
                      {criteria.map((c) => (
                        <MatrixCell
                          key={c.key}
                          cell={cellOf(a, o.key, c.key)}
                          label={t.cellLabel({ criterion: c.displayName, source: o.displayName })}
                          selected={isSel(panel, o.key, c.key)}
                          onOpen={() => open(o.key, c.key)}
                        />
                      ))}
                      {canEdit ? <td className="table__cell rv-cell--add" aria-hidden="true" /> : null}
                    </tr>
                  ))}
                  {canEdit ? (
                    <tr className="table__row rv-add-row">
                      <th className="table__cell rv-paper" scope="row">
                        <Button size="sm" variant="ghost" onPress={() => setAddPapers(true)} isDisabled={busy}>
                          <PlusIcon className="i" aria-hidden />
                          {t.addPapers}
                        </Button>
                      </th>
                      <td className="table__cell" colSpan={criteria.length + 1} />
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {/* Phones: one card per paper, each criterion a row (the table is hidden by a container query). */}
          <div className="rv-cards">
            {options.map((o) => (
              <section key={o.key} className="card rv-card" aria-label={o.displayName}>
                <div className="rv-card__head">
                  <div className="grow" style={{ minWidth: 0 }}>
                    {paperTitle(o)}
                    {o.description ? <div className="t-xs muted truncate">{o.description}</div> : null}
                  </div>
                  {rowMenu(o)}
                </div>
                <ul className="rv-card__list">
                  {criteria.map((c) => {
                    const cell = cellOf(a, o.key, c.key);
                    const f = finding(cell);
                    return (
                      <li key={c.key}>
                        <button
                          type="button"
                          className={`rv-card__row${f.none ? " rv-cell--none" : ""}${isSel(panel, o.key, c.key) ? " is-selected" : ""}`}
                          aria-label={t.cardRow({ criterion: c.displayName, source: o.displayName, text: f.text })}
                          aria-current={isSel(panel, o.key, c.key) || undefined}
                          onClick={() => open(o.key, c.key)}
                        >
                          <span className="rv-card__label" translate="no">
                            {c.displayName}
                          </span>
                          <span className="rv-card__text">
                            {f.pending ? (
                              <Skeleton className="skeleton--line" style={{ width: "70%" }} />
                            ) : (
                              <>
                                <span translate={f.none ? undefined : "no"}>{f.text}</span>
                                {f.page ? (
                                  <>
                                    {" "}
                                    <span className="cite" aria-hidden="true">
                                      {t.page(f.page)}
                                    </span>
                                  </>
                                ) : null}
                              </>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {canEdit ? (
              <div className="row gap-8">
                <Button size="sm" onPress={() => setAddPapers(true)} isDisabled={busy}>
                  <PlusIcon className="i" aria-hidden />
                  {t.addPapers}
                </Button>
              </div>
            ) : null}
          </div>
        </>
      ) : (
        <EmptyState
          icon={TableIcon}
          title={options.length ? t.noCriteriaTitle : t.noPapersTitle}
          description={options.length ? t.noCriteriaText : t.noPapersText}
          actions={
            canEdit ? (
              <Button variant="primary" onPress={() => (options.length ? setAddCrit(true) : setAddPapers(true))}>
                <PlusIcon className="i" aria-hidden />
                {options.length ? t.addCriterion : t.addPapers}
              </Button>
            ) : null
          }
          boxed
        />
      )}

      <AddPapersDialog artifact={a} isOpen={addPapers} onClose={() => setAddPapers(false)} onAdd={(list) => void matrix.addOptions(list)} />
      <AddCriterionDialog artifact={a} spaceType={space?.spaceType} isOpen={addCrit} onClose={() => setAddCrit(false)} onAdd={addCriterion} />
    </div>
  );
}

/** What a cell says (preview cell text): the finding, or why there is none. */
function finding(cell: ReviewCell | undefined): { text: string; none: boolean; pending: boolean; page?: number } {
  if (!cell || cell.state === "GENERATING") return { text: "", none: false, pending: true };
  const t = textOf(workText).review;
  if (cell.available === false) return { text: t.cellHidden, none: true, pending: false };
  if (cell.state === "FAILED") return { text: t.cellFailed, none: true, pending: false };
  if (cell.state === "NOT_FOUND") return { text: t.cellNotFound, none: true, pending: false };
  return { text: cell.summary ?? "—", none: false, pending: false, page: cell.citations?.map((c) => highlightPage(c.highlights)).find(Boolean) };
}

/** One finding (preview `rv-cell`): summary + page chip; skeleton while it is read. */
function MatrixCell({ cell, label, selected, onOpen }: { cell: ReviewCell | undefined; label: string; selected: boolean; onOpen: () => void }) {
  const t = useMessages(workText).review;
  const f = finding(cell);
  if (f.pending)
    return (
      <td className="table__cell rv-cell" aria-busy="true">
        <Skeleton className="skeleton--line" style={{ width: "86%" }} />
        <Skeleton className="skeleton--line mt-8" style={{ width: "54%" }} />
      </td>
    );
  return (
    <td
      className={`table__cell rv-cell${f.none ? " rv-cell--none" : ""}${selected ? " is-selected" : ""}`}
      role="button"
      tabIndex={0}
      aria-label={`${label}: ${f.text}`}
      aria-current={selected || undefined}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <span className="rv-cell__text" translate={f.none ? undefined : "no"}>
        {f.text}
      </span>
      {f.page ? (
        <span className="cite" aria-hidden="true">
          {t.page(f.page)}
        </span>
      ) : null}
    </td>
  );
}

/* Row and column menus are secondary: they show on hover or keyboard focus (always on touch). */
function ColumnMenu({ label, first, last, isDisabled, onMove, onRemove }: { label: string; first: boolean; last: boolean; isDisabled: boolean; onMove: (by: -1 | 1) => void; onRemove: () => void }) {
  const t = useMessages(workText).review;
  const onAction = (key: Key) => {
    if (key === "left") onMove(-1);
    else if (key === "right") onMove(1);
    else if (key === "remove") onRemove();
  };
  return (
    <Dropdown>
      <IconButton icon={MoreIcon} tip={t.optionsFor({ label })} size="sm" showTip={false} isDisabled={isDisabled} className="rv-more" />
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={t.optionsFor({ label })} onAction={onAction} disabledKeys={[...(first ? ["left"] : []), ...(last ? ["right"] : [])]}>
          <Dropdown.Item id="left" textValue={t.moveLeft}>
            <ArrowLeftIcon className="i" aria-hidden />
            <Label>{t.moveLeft}</Label>
          </Dropdown.Item>
          <Dropdown.Item id="right" textValue={t.moveRight}>
            <ArrowRightIcon className="i" aria-hidden />
            <Label>{t.moveRight}</Label>
          </Dropdown.Item>
          <Separator />
          <Dropdown.Item id="remove" textValue={t.removeColumn} variant="danger">
            <TrashIcon className="i" aria-hidden />
            <Label>{t.removeColumn}</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

function RowMenu({ label, doc, isDisabled, onReread, onRemove }: { label: string; doc: string | null; isDisabled: boolean; onReread: () => void; onRemove: () => void }) {
  const router = useRouter();
  const t = useMessages(workText).review;
  const onAction = (key: Key) => {
    if (key === "open" && doc) router.push(`/doc/${resourceId(doc)}`);
    else if (key === "reread") onReread();
    else if (key === "remove") onRemove();
  };
  return (
    <Dropdown>
      <IconButton icon={MoreIcon} tip={t.optionsFor({ label })} size="sm" showTip={false} isDisabled={isDisabled} className="rv-more" />
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={t.optionsFor({ label })} onAction={onAction}>
          {doc ? (
            <Dropdown.Item id="open" textValue={t.openDocument}>
              <FileTextIcon className="i" aria-hidden />
              <Label>{t.openDocument}</Label>
            </Dropdown.Item>
          ) : null}
          <Dropdown.Item id="reread" textValue={t.readAgainPaper}>
            <RetryIcon className="i" aria-hidden />
            <Label>{t.readAgainPaper}</Label>
          </Dropdown.Item>
          <Separator />
          <Dropdown.Item id="remove" textValue={t.removePaper} variant="danger">
            <TrashIcon className="i" aria-hidden />
            <Label>{t.removePaper}</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/* ═══════════════ Evidence panel ═══════════════ */

/**
 * Preview `rvPanel`: non-modal, beside the review; selecting another cell updates it. Re-read restates the
 * finding from its cited text; Copy citation; Open document. Escape closes it.
 */
export function EvidencePanel({ artifact: a, canEdit, actions, setPanel, at }: WorkViewProps & { at: CellKey }) {
  const router = useRouter();
  const t = useMessages(workText).review;
  const [rereading, setRereading] = useState(false);
  const opt = a.evidenceReview?.options?.find((o) => o.key === at.option);
  const crit = a.evidenceReview?.criteria?.find((c) => c.key === at.criterion);
  const cell = cellOf(a, at.option, at.criterion);
  const doc = optionDoc(a, at.option);
  const first = cell?.citations?.find((c) => c.available !== false);
  const generating = rereading || cell?.state === "GENERATING";
  const close = () => setPanel(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setPanel(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [setPanel]);
  /* A removed row or column closes the panel. */
  useEffect(() => {
    if (!opt || !crit) setPanel(null);
  }, [opt, crit, setPanel]);
  if (!opt || !crit) return null;

  const reread = async () => {
    setRereading(true);
    const ok = await actions.revise({ cells: [at] }, { failure: t.readAgainFailed });
    setRereading(false);
    if (ok) toast(t.restated);
  };

  let evidence: React.ReactNode = null;
  if (cell?.available === false) evidence = <Callout className="mt-24" title={t.hiddenTitle} description={t.hiddenText} />;
  else if (cell?.state === "FAILED") evidence = <Callout className="mt-24" tone="warning" title={t.failedTitle} description={t.failedText} />;
  else if (cell?.state === "NOT_FOUND" || (cell && !cell.citations?.length))
    evidence = <Callout className="mt-24" title={t.notFoundTitle} description={t.notFoundText({ criterion: crit.displayName })} />;
  else if (cell)
    evidence = (
      <>
        <div className="t-label mt-24 mb-8">{t.evidence}</div>
        <div className="stack gap-16">
          {(cell.citations ?? [])
            .filter((c) => c.available !== false)
            .map((c, i) => (
              <div key={`${c.item}-${c.refs?.join(",")}-${i}`}>
                <div className="row gap-12">
                  <FileIcon name={c.displayName} size="lg" />
                  <div className="grow" style={{ minWidth: 0 }}>
                    <Link className="rv-ev__name truncate" href={citationHref(c)} translate="no">
                      {c.displayName}
                    </Link>
                    {locationLabel(c) ? <div className="t-xs muted truncate">{locationLabel(c)}</div> : null}
                  </div>
                </div>
                {c.quote ? (
                  <blockquote className="rv-ev__quote" translate="no">
                    <mark className="evidence is-focus">{c.quote}</mark>
                  </blockquote>
                ) : null}
              </div>
            ))}
        </div>
      </>
    );

  return (
    <aside className="split__panel rv-panel" aria-label={t.evidence}>
      <div className="panel__header">
        <div className="panel__title truncate" translate="no">
          {opt.displayName ?? t.sourceFallback}
        </div>
        {canEdit ? <IconButton icon={RetryIcon} tip={t.readAgain} size="sm" onPress={() => void reread()} isDisabled={generating} /> : null}
        {first ? (
          <IconButton icon={CopyIcon} tip={t.copyCitation} size="sm" onPress={() => void navigator.clipboard.writeText(citationText(first)).then(() => toast(t.citationCopied))} />
        ) : null}
        <IconButton icon={XIcon} tip={t.closeEvidence} size="sm" onPress={close} />
      </div>
      <div className="panel__body">
        <div className="t-label mb-8" translate="no">
          {crit.displayName}
        </div>
        <p className="rv-ev__finding">
          {generating ? (
            <span className="row gap-8 muted">
              <Spinner size="sm" />
              {t.readingAgain}
            </span>
          ) : (
            <span translate="no">{cell?.summary || "—"}</span>
          )}
        </p>
        {generating ? null : evidence}
        {first || doc ? (
          <div className="mt-16">
            <Button size="sm" variant="secondary" onPress={() => router.push(first ? citationHref(first) : `/doc/${resourceId(doc)}`)}>
              <ArrowUpRightIcon className="i" aria-hidden />
              {t.openDocument}
            </Button>
          </div>
        ) : null}
      </div>
    </aside>
  );
}

/* ═══════════════ Add papers / criterion ═══════════════ */

/**
 * Preview `M['rv-add-paper']`: search, pick several, each row fills in as it is read; a review compares up to
 * MAX_REVIEW_SOURCES. The API can't add source items to an artifact, so the candidates are the review's own
 * sources that aren't rows yet.
 */
function AddPapersDialog({ artifact: a, isOpen, onClose, onAdd }: { artifact: Artifact; isOpen: boolean; onClose: () => void; onAdd: (list: ReviewEntry[]) => void }) {
  const t = useMessages(workText).review;
  const docs = useDocs(isOpen ? (a.sourceItems ?? []) : []);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const rows = useMemo(() => new Set((a.evidenceReview?.options ?? []).map((o) => o.key)), [a.evidenceReview?.options]);
  const left = (a.sourceItems ?? []).map((s) => docs.byName.get(s)).filter((d) => !!d && !rows.has(resourceId(d.name)));
  const needle = q.trim().toLowerCase();
  const shown = left.filter((d) => !needle || [d?.displayName, d?.ancestors?.[0]?.displayName].some((t) => t?.toLowerCase().includes(needle)));
  const room = Math.max(0, MAX_REVIEW_SOURCES - rows.size);
  const n = picked.length;
  const reset = () => {
    setQ("");
    setPicked([]);
    setErr("");
  };
  const close = () => {
    reset();
    onClose();
  };
  const toggle = (name: string) => {
    setPicked(picked.includes(name) ? picked.filter((x) => x !== name) : [...picked, name]);
    setErr("");
  };
  const add = () => {
    if (!n) {
      setErr(t.pickDoc);
      return;
    }
    if (n > room) {
      setErr(
        room > 0
          ? t.roomLeft({ max: MAX_REVIEW_SOURCES, room })
          : t.full({ max: MAX_REVIEW_SOURCES }),
      );
      return;
    }
    const list = left.filter((d) => !!d && picked.includes(d.name ?? "")).map((d) => optionOf(d!));
    close();
    onAdd(list);
  };
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(o) => !o && close()}>
      <Modal.Container size="md">
        <Modal.Dialog>
          <Modal.CloseTrigger aria-label={t.close} />
          <Modal.Header>
            <Modal.Heading>{t.addPapers}</Modal.Heading>
            <p className="modal__description">{t.addPapersText}</p>
          </Modal.Header>
          <Modal.Body>
            {docs.isPending ? (
              <div className="stack gap-8">
                <Skeleton className="skeleton--line" />
                <Skeleton className="skeleton--line" style={{ width: "80%" }} />
              </div>
            ) : !left.length ? (
              <EmptyState icon={FileTextIcon} title={t.allInTitle} description={t.allInText} compact />
            ) : (
              <>
                <SearchInput value={q} onChange={setQ} placeholder={t.searchDocs} label={t.searchDocs} />
                {shown.length ? (
                  <div className="option-list rv-options mt-12" role="group" aria-label={t.documents}>
                    {shown.map((d) => (
                      <Checkbox key={d?.name} isSelected={picked.includes(d?.name ?? "")} onChange={() => toggle(d?.name ?? "")}>
                        <Checkbox.Content>
                          <Checkbox.Control>
                            <Checkbox.Indicator />
                          </Checkbox.Control>
                          <span className="checkbox__label">
                            <span className="rv-opt">
                              <FileIcon mime={d?.document?.mimeType} name={d?.document?.fileName} size="sm" />
                              <span className="rv-opt__text">
                                <span className="rv-opt__title truncate" translate="no">
                                  {d?.displayName}
                                </span>
                                {d?.ancestors?.[0]?.displayName ? (
                                  <span className="rv-opt__meta truncate" translate="no">
                                    {d.ancestors[0].displayName}
                                  </span>
                                ) : null}
                              </span>
                            </span>
                          </span>
                        </Checkbox.Content>
                      </Checkbox>
                    ))}
                  </div>
                ) : (
                  <p className="t-sm muted rv-options__empty">{t.noMatch}</p>
                )}
              </>
            )}
            {err ? (
              <div className="field-error mt-8" role="alert">
                <AlertCircleIcon className="i" aria-hidden />
                <span>{err}</span>
              </div>
            ) : null}
          </Modal.Body>
          <Modal.Footer>
            <span className="modal__footer-start t-sm muted">
              {n ? t.pickedRoom({ picked: n, room }) : left.length ? t.room(room) : ""}
            </span>
            <Button slot="close" variant="ghost">
              {left.length ? t.cancel : t.close}
            </Button>
            {left.length ? (
              <Button variant="primary" onPress={add}>
                <PlusIcon className="i" aria-hidden />
                {n ? t.addN(n) : t.addPapers}
              </Button>
            ) : null}
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

function AddCriterionDialog({
  artifact: a,
  spaceType,
  isOpen,
  onClose,
  onAdd,
}: {
  artifact: Artifact;
  spaceType: string | undefined;
  isOpen: boolean;
  onClose: () => void;
  onAdd: (label: string) => void;
}) {
  const t = useMessages(workText).review;
  const [label, setLabel] = useState("");
  const [err, setErr] = useState("");
  const have = useMemo(() => new Set((a.evidenceReview?.criteria ?? []).map((c) => (c.displayName ?? "").toLowerCase())), [a.evidenceReview?.criteria]);
  const sugg = [...new Set([...criteriaFor(spaceType), ...suggestionsFor(spaceType)])].filter((s) => !have.has(s.toLowerCase()));
  const submit = (value = label) => {
    const v = value.trim().replace(/^./, (m) => m.toUpperCase());
    if (!v) {
      setErr(t.nameIt);
      return;
    }
    if (have.has(v.toLowerCase())) {
      setErr(t.duplicate);
      return;
    }
    setLabel("");
    setErr("");
    onClose();
    onAdd(v);
  };
  return (
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(o) => {
        if (!o) {
          setErr("");
          onClose();
        }
      }}
    >
      <Modal.Container size="sm">
        <Modal.Dialog>
          <Modal.CloseTrigger aria-label={t.close} />
          <Modal.Header>
            <Modal.Heading>{t.addCriterion}</Modal.Heading>
            <p className="modal__description">{t.addCriterionText}</p>
          </Modal.Header>
          <Modal.Body>
            <TextField
              value={label}
              onChange={(v) => {
                setLabel(v);
                setErr("");
              }}
              isInvalid={!!err}
              autoFocus
              fullWidth
              maxLength={40}
            >
              <Label>{t.compareWhat}</Label>
              <Input
                placeholder={t.criterionPlaceholder}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submit();
                }}
              />
              <FieldError>{err}</FieldError>
            </TextField>
            {sugg.length ? (
              <div className="mt-16">
                <div className="t-label mb-8">{t.suggested}</div>
                <div className="row gap-8 wrap">
                  {sugg.map((s) => (
                    <button key={s} type="button" className="rv-chip" onClick={() => submit(s)}>
                      <PlusIcon className="i i-sm" aria-hidden />
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </Modal.Body>
          <Modal.Footer>
            <Button slot="close" variant="ghost">
              {t.cancel}
            </Button>
            <Button variant="primary" onPress={() => submit()}>
              <PlusIcon className="i" aria-hidden />
              {t.addCriterion}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
