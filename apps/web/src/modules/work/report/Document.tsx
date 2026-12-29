"use client";

import { Button, Dropdown, Label, Separator, Spinner } from "@heroui/react";
import { Fragment, memo, useEffect, useRef, useState, type CSSProperties, type Key, type ReactNode } from "react";

import { EmptyState, IconButton, LinkButton } from "@/components/ui";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CornerDownRightIcon,
  HashIcon,
  MoreIcon,
  PencilIcon,
  PlusIcon,
  RefreshIcon,
  TrashIcon,
} from "@/components/ui/icons";

import { AddRow, BlockView } from "./Blocks";
import { anchors, useLayout, useMarks, useNumbers, useReview, useTools } from "./context";
import { FigureBox } from "./Figure";
import {
  FRONT_TEXTS,
  GAP,
  deleteSection,
  insertSection,
  moveSection,
  newHeadingTitle,
  renameHeading,
  sameSection,
  sectionIndexAt,
  sectionsOf,
  setAbbreviations,
  setHeaderText,
  setNumbered,
  setStudents,
  siblingOf,
  type FrontPart,
  type FrontText,
  type Section,
} from "./model";
import { AutoTextArea, GapMark, ReportMarkdown, useBuffered } from "./parts";

const GAP_SPLIT = new RegExp(`(${GAP.source})`);

/** Plain text of the header with its gap markers marked; empty text is itself a gap, said in the report's words. */
export function Marked({ text }: { text: string }) {
  const { t } = useTools();
  const { labels } = useLayout();
  if (!text.trim()) return <GapMark label={t.block.gapMark}>[{labels.gap}]</GapMark>;
  return (
    <>
      {text.split(GAP_SPLIT).map((part, i) =>
        // The split keeps the markers: every second piece is one.
        i % 2 ? (
          <GapMark key={i} label={t.block.gapMark}>
            {part}
          </GapMark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/* ═══════════════ Cover ═══════════════ */

/** The cover as the download lays it out, from the header alone. `small` is the panel's live preview. */
export function CoverPage({ small }: { small?: boolean }) {
  const { t } = useTools();
  const { report, labels } = useLayout();
  const h = report.header;
  const named = h.students.filter((s) => s.name.trim() || s.student_id.trim());
  const row = (label: string, value: ReactNode) => (
    <div className="rp-cover__row">
      <span className="rp-cover__label">{label}:</span>
      <span className="rp-cover__value">{value}</span>
    </div>
  );
  return (
    <div className={small ? "rp-cover rp-cover--small" : "rp-cover"} translate="no">
      <div className="rp-cover__top">
        {h.school !== undefined ? (
          <p className="rp-cover__school">
            {h.school.trim() ? (
              h.school.split(" | ").map((part, i) => (
                <span key={i}>
                  <Marked text={part} />
                </span>
              ))
            ) : (
              <Marked text="" />
            )}
          </p>
        ) : null}
        {h.faculty !== undefined ? (
          <p className="rp-cover__school">
            <Marked text={h.faculty} />
          </p>
        ) : null}
      </div>
      {h.logo !== undefined ? (
        <div className="rp-cover__logo">{h.logo ? <FigureBox src={h.logo} alt={t.doc.logo} /> : <GapMark label={t.block.gapMark}>[{t.doc.logo}]</GapMark>}</div>
      ) : null}
      <div className="rp-cover__mid">
        {h.kind_label !== undefined ? (
          <p className="rp-cover__kind">
            <Marked text={h.kind_label} />
          </p>
        ) : null}
        {h.course !== undefined ? (
          <p className="rp-cover__course">
            {labels.cover.course}: <Marked text={h.course} />
          </p>
        ) : null}
        {h.title !== undefined ? (
          <>
            <p className="rp-cover__topic">{labels.cover.title}</p>
            <p className="rp-cover__title">
              <Marked text={h.title} />
            </p>
          </>
        ) : null}
      </div>
      <div className="rp-cover__rows">
        {h.supervisor !== undefined ? row(labels.cover.supervisor, <Marked text={h.supervisor} />) : null}
        {h.class_code !== undefined ? row(labels.cover.class_code, <Marked text={h.class_code} />) : null}
        {row(
          labels.cover.students,
          named.length ? (
            named.map((s, i) => (
              <span key={i} className="rp-cover__student">
                <Marked text={s.name} />
                {s.student_id.trim() ? ` – ${s.student_id}` : null}
              </span>
            ))
          ) : (
            <Marked text="" />
          ),
        )}
      </div>
      {h.place_date !== undefined ? (
        <p className="rp-cover__place">
          <Marked text={h.place_date} />
        </p>
      ) : null}
    </div>
  );
}

function CoverSheet() {
  const { t, setUi } = useTools();
  const { canEdit } = useLayout();
  return (
    <article className="rp-sheet rp-sheet--cover" id={anchors.cover} tabIndex={-1} aria-label={t.doc.cover}>
      {canEdit ? (
        <div className="rp-sheet__act">
          <Button size="sm" variant="secondary" onPress={() => setUi({ tab: "cover", drawer: "panel" })}>
            <PencilIcon className="i" aria-hidden />
            {t.doc.editCover}
          </Button>
        </div>
      ) : null}
      <CoverPage />
    </article>
  );
}

/* ═══════════════ Front parts ═══════════════ */

const tidyLong = (text: string) => text.replace(/\r\n?/g, "\n").trim();

/** A front part the author writes (declaration, acknowledgements, summary): plain paragraphs, stored in the header. */
function FrontTextPart({ part }: { part: FrontText }) {
  const { t, doc } = useTools();
  const { report, labels, canEdit } = useLayout();
  const stored = report.header[part] ?? "";
  const [typed, change] = useBuffered(stored, tidyLong, (text) => doc.edit((r) => setHeaderText(r, part, text)));
  if (!canEdit)
    return (
      <div className="rp-prose" translate="no">
        {stored.trim() ? (
          stored.split(/\n{2,}/).map((p, i) => (
            <p key={i}>
              <Marked text={p} />
            </p>
          ))
        ) : (
          <p>
            <Marked text="" />
          </p>
        )}
      </div>
    );
  const needed = !stored.trim() || GAP.test(stored);
  return (
    <div className="rp-front__text">
      {needed ? (
        <p className="rp-front__need">
          <GapMark label={t.block.gapMark}>{t.doc.frontNeeded}</GapMark>
        </p>
      ) : null}
      <AutoTextArea className="rp-front__area" aria-label={labels.front[part]} value={typed} placeholder={t.doc.frontPlaceholder(labels.front[part])} translate="no" spellCheck rows={3} onText={change} />
    </div>
  );
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** One cell of a header table (abbreviations, task assignment): typed here, stored tidied. */
function CellField({ value, label, onCommit, placeholder }: { value: string; label: string; onCommit: (text: string) => void; placeholder?: string }) {
  const [typed, change] = useBuffered(value, oneLine, onCommit);
  return <input className="rp-grid__cell" value={typed} aria-label={label} placeholder={placeholder} translate="no" onChange={(e) => change(e.target.value)} />;
}

function Abbreviations() {
  const { t, doc } = useTools();
  const { report, labels, canEdit } = useLayout();
  const list = report.header.abbreviations;
  const [short, meaning] = labels.abbreviationColumns;
  const store = (next: typeof list) => doc.edit((r) => setAbbreviations(r, next));
  return (
    <>
      {list.length || !canEdit ? (
        <div className="rp-grid rp-grid--plain">
          <table>
            <thead>
              <tr>
                <th>{short}</th>
                <th>{meaning}</th>
                {canEdit ? <th className="rp-grid__act" /> : null}
              </tr>
            </thead>
            <tbody>
              {list.map((a, i) => (
                <tr key={i}>
                  <td>{canEdit ? <CellField value={a.short} label={`${short} ${i + 1}`} onCommit={(text) => text && store(list.map((x, j) => (j === i ? { ...x, short: text } : x)))} /> : a.short}</td>
                  <td>{canEdit ? <CellField value={a.meaning} label={`${meaning} ${i + 1}`} onCommit={(text) => store(list.map((x, j) => (j === i ? { ...x, meaning: text } : x)))} /> : a.meaning}</td>
                  {canEdit ? (
                    <td className="rp-grid__act">
                      <IconButton icon={TrashIcon} tip={t.doc.removeAbbreviation(a.short)} size="sm" onPress={() => store(list.filter((_, j) => j !== i))} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {canEdit ? <NewAbbreviation onAdd={(entry) => store([...list, entry])} taken={list.map((a) => a.short)} /> : null}
    </>
  );
}

function NewAbbreviation({ onAdd, taken }: { onAdd: (entry: { short: string; meaning: string }) => void; taken: readonly string[] }) {
  const { t } = useTools();
  const { labels } = useLayout();
  const [short, setShort] = useState("");
  const [meaning, setMeaning] = useState("");
  const [shortLabel, meaningLabel] = labels.abbreviationColumns;
  const clean = oneLine(short);
  const add = () => {
    if (!clean || taken.includes(clean)) return;
    onAdd({ short: clean, meaning: oneLine(meaning) });
    setShort("");
    setMeaning("");
  };
  return (
    <form
      className="rp-front__new"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <input className="input" value={short} aria-label={shortLabel} placeholder={shortLabel} translate="no" onChange={(e) => setShort(e.target.value)} />
      <input className="input grow" value={meaning} aria-label={meaningLabel} placeholder={meaningLabel} translate="no" onChange={(e) => setMeaning(e.target.value)} />
      <Button size="sm" variant="secondary" type="submit" isDisabled={!clean || taken.includes(clean)}>
        <PlusIcon className="i" aria-hidden />
        {t.doc.addAbbreviation}
      </Button>
    </form>
  );
}

/** The task assignment table: names and student numbers are the cover's; work and share are typed here. */
function Assignments() {
  const { doc } = useTools();
  const { report, labels, canEdit } = useLayout();
  const students = report.header.students;
  const [, , , work, share] = labels.assignmentColumns;
  const store = (i: number, patch: { work?: string; share?: string }) => doc.edit((r) => setStudents(r, r.header.students.map((s, j) => (j === i ? { ...s, ...patch } : s))));
  return (
    <div className="rp-grid rp-grid--plain">
      <table>
        <thead>
          <tr>
            {labels.assignmentColumns.map((column) => (
              <th key={column}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {students.length ? (
            students.map((s, i) => (
              <tr key={i}>
                <td className="num">{i + 1}</td>
                <td translate="no">
                  <Marked text={s.name} />
                </td>
                <td translate="no">{s.student_id}</td>
                <td>{canEdit ? <CellField value={s.work} label={`${work} ${i + 1}`} onCommit={(text) => store(i, { work: text })} /> : s.work}</td>
                <td>{canEdit ? <CellField value={s.share} label={`${share} ${i + 1}`} onCommit={(text) => store(i, { share: text })} /> : s.share}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={5}>
                <Marked text="" />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** A list the download builds (contents, figures, tables): shown as it stands, with the page numbers left to the file. */
function BuiltList({ part }: { part: "contents" | "figures" | "tables" }) {
  const { t, jump } = useTools();
  const { sections, blocks, labels } = useLayout();
  const { captionLabels } = useNumbers();
  const entries =
    part === "contents"
      ? sections.map((s) => ({ id: anchors.section(s.index), level: s.level, text: `${s.number ? (s.level === 1 ? `${labels.chapter} ${s.number}. ` : `${s.number}. `) : ""}${s.title}` }))
      : blocks
          .filter((b) => b.kind === (part === "figures" ? "figure" : "table") && captionLabels.has(b.start))
          .map((b) => ({ id: anchors.block(b.start), level: 1, text: `${captionLabels.get(b.start)}. ${b.caption ?? ""}` }));
  return (
    <>
      {entries.length ? (
        <ol className="rp-built" translate="no">
          {entries.map((e) => (
            <li key={e.id} className={`rp-built__item rp-built__item--l${e.level}`}>
              <button type="button" className="rp-built__link" onClick={() => jump(e.id)}>
                {e.text}
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      <p className="rp-sheet__note">{entries.length ? t.doc.pageNumbers : t.doc.builtEmpty}</p>
    </>
  );
}

function FrontSheet({ part }: { part: FrontPart }) {
  const { t } = useTools();
  const { labels } = useLayout();
  const isText = (FRONT_TEXTS as readonly string[]).includes(part);
  return (
    <article className="rp-sheet rp-sheet--front" id={anchors.front(part)} tabIndex={-1} aria-label={labels.front[part]}>
      <h2 className="rp-h rp-h--front" translate="no">
        {labels.front[part]}
      </h2>
      {isText ? (
        <FrontTextPart part={part as FrontText} />
      ) : part === "abbreviations" ? (
        <Abbreviations />
      ) : part === "assignments" ? (
        <Assignments />
      ) : part === "supervisor_comments" ? (
        <p className="rp-sheet__note">{t.doc.commentsNote}</p>
      ) : (
        <BuiltList part={part as "contents" | "figures" | "tables"} />
      )}
    </article>
  );
}

/* ═══════════════ Headings ═══════════════ */

interface HeadProps {
  section: Section;
  canEdit: boolean;
  busy: boolean;
  /** The section has a sibling to swap with before / after it. */
  canUp: boolean;
  canDown: boolean;
  /** The report's word for a chapter ("CHƯƠNG"). */
  chapter: string;
  /** Its title is being renamed in place. */
  renaming: boolean;
}

function SectionMenu({ section: s, canUp, canDown, busy }: Pick<HeadProps, "section" | "canUp" | "canDown" | "busy">) {
  const { t, doc, run, removeWithUndo, setRenaming, jump } = useTools();
  const at = s.heading.start;
  /** Adds an empty section of `level` after this one and opens its name for typing. */
  const add = (level: 1 | 2 | 3) => {
    let start = -1;
    const done = doc.edit((r, where) => {
      const placed = insertSection(r, sectionIndexAt(r, where), { level, title: newHeadingTitle(r.header.language, level), numbered: true });
      start = sectionsOf(placed.report)[placed.index - 1]!.heading.start;
      return placed.report;
    }, at);
    if (done && start >= 0) setRenaming(start);
  };
  const onAction = (key: Key) => {
    const k = String(key);
    if (k === "write") {
      const map = doc.close();
      const now = doc.current();
      if (now) void run(`Write: ${sectionIndexAt(now, map(at))}`);
    } else if (k === "up" || k === "down") {
      let index = s.index;
      const done = doc.edit((r, where) => {
        const moved = moveSection(r, sectionIndexAt(r, where), k === "up" ? -1 : 1);
        index = moved.index;
        return moved.report;
      }, at);
      if (done) setTimeout(() => jump(anchors.section(index)));
    } else if (k === "below") add(s.level);
    else if (k === "child") add(Math.min(3, s.level + 1) as 2 | 3);
    else if (k === "number") doc.edit((r, where) => setNumbered(r, sectionIndexAt(r, where), !s.numbered), at);
    else if (k === "delete") removeWithUndo(t.heading.deleted(s.title), (r, where) => deleteSection(r, sectionIndexAt(r, where)), at);
  };
  const disabled = [...(canUp ? [] : ["up"]), ...(canDown ? [] : ["down"]), ...(busy ? ["write"] : [])];
  const hasText = s.blocks.length > 0;
  return (
    <Dropdown>
      <IconButton icon={MoreIcon} tip={t.heading.more} size="sm" showTip={false} className="rp-head__more" />
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={t.heading.more} onAction={onAction} disabledKeys={disabled}>
          <Dropdown.Item id="write" textValue={hasText ? t.heading.writeAgain : t.heading.write}>
            {hasText ? <RefreshIcon className="i" aria-hidden /> : <PencilIcon className="i" aria-hidden />}
            <Label>{hasText ? t.heading.writeAgain : t.heading.write}</Label>
          </Dropdown.Item>
          <Separator />
          <Dropdown.Item id="up" textValue={t.heading.moveUp}>
            <ArrowUpIcon className="i" aria-hidden />
            <Label>{t.heading.moveUp}</Label>
          </Dropdown.Item>
          <Dropdown.Item id="down" textValue={t.heading.moveDown}>
            <ArrowDownIcon className="i" aria-hidden />
            <Label>{t.heading.moveDown}</Label>
          </Dropdown.Item>
          <Separator />
          <Dropdown.Item id="below" textValue={s.level === 1 ? t.heading.addChapter : t.heading.addBelow}>
            <PlusIcon className="i" aria-hidden />
            <Label>{s.level === 1 ? t.heading.addChapter : t.heading.addBelow}</Label>
          </Dropdown.Item>
          {s.level < 3 ? (
            <Dropdown.Item id="child" textValue={t.heading.addChild}>
              <CornerDownRightIcon className="i" aria-hidden />
              <Label>{t.heading.addChild}</Label>
            </Dropdown.Item>
          ) : null}
          {s.heading.appendix ? null : (
            <Dropdown.Item id="number" textValue={s.numbered ? t.heading.numberOff : t.heading.numberOn}>
              <HashIcon className="i" aria-hidden />
              <Label>{s.numbered ? t.heading.numberOff : t.heading.numberOn}</Label>
            </Dropdown.Item>
          )}
          <Separator />
          <Dropdown.Item id="delete" textValue={t.heading.delete} variant="danger">
            <TrashIcon className="i" aria-hidden />
            <Label>{t.heading.delete}</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** A heading: its computed number (never typed), its title renamed in place, and its ⋯. */
function SectionHead({ section: s, canEdit, busy, canUp, canDown, chapter, renaming }: HeadProps) {
  const { t, doc, setRenaming } = useTools();
  const editingName = canEdit && renaming;
  const [name, setName] = useState(s.title);
  const input = useRef<HTMLInputElement>(null);
  // Enter commits, then the field unmounts and blurs: one commit per rename.
  const settled = useRef(false);
  useEffect(() => {
    if (!editingName) return;
    settled.current = false;
    setName(s.title);
    input.current?.focus({ preventScroll: true });
    input.current?.select();
    // Opens with the stored title; later renders (the report re-read) must not reset what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingName]);
  const commit = (apply: boolean) => {
    if (settled.current) return;
    settled.current = true;
    setRenaming(null);
    if (apply && name.trim() && name.trim() !== s.title) doc.edit((r, at) => renameHeading(r, sectionIndexAt(r, at), name), s.heading.start);
  };
  const Tag = s.level === 1 ? "h2" : s.level === 2 ? "h3" : "h4";
  const number = s.number ? (s.level === 1 ? `${chapter} ${s.number}. ` : `${s.number}. `) : "";
  return (
    <div className={`rp-head rp-head--l${s.level}`}>
      <Tag className={`rp-h rp-h--l${s.level}`} id={anchors.section(s.index)} tabIndex={-1} translate="no">
        {number ? <span className="rp-h__n">{number}</span> : null}
        {editingName ? (
          <input
            ref={input}
            className="rp-h__input"
            value={name}
            aria-label={t.heading.title}
            maxLength={300}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => commit(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit(true);
              else if (e.key === "Escape") commit(false);
            }}
          />
        ) : canEdit ? (
          <button type="button" className="rp-h__title" title={t.heading.rename} onClick={() => setRenaming(s.heading.start)}>
            <Marked text={s.title} />
          </button>
        ) : (
          <Marked text={s.title} />
        )}
      </Tag>
      {canEdit ? <SectionMenu section={s} canUp={canUp} canDown={canDown} busy={busy} /> : null}
    </div>
  );
}

function SectionSheet({ writing, ...head }: HeadProps & { writing: boolean }) {
  const { t, run, doc } = useTools();
  const { section: s, canEdit, busy } = head;
  const last = s.blocks[s.blocks.length - 1];
  return (
    <section className="rp-sec">
      <SectionHead {...head} />
      {s.blocks.map((b, i) => (
        <BlockView key={i} block={b} />
      ))}
      {s.empty ? (
        <div className="rp-sec__empty">
          {writing ? (
            <span className="rp-sec__writing" role="status">
              <Spinner size="sm" />
              {t.contents.writing}…
            </span>
          ) : (
            <>
              <span className="muted">{t.heading.emptyText}</span>
              {canEdit && !busy ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    const map = doc.close();
                    const now = doc.current();
                    if (now) void run(`Write: ${sectionIndexAt(now, map(s.heading.start))}`);
                  }}
                >
                  <PencilIcon className="i" aria-hidden />
                  {t.heading.write}
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      {canEdit ? <AddRow after={last ? last.start : s.heading.start} /> : null}
    </section>
  );
}

/**
 * A section: its heading, its own text, what to add. Drawn from what it is given and the page's tools alone, so it is
 * drawn again only when its own heading, number or blocks changed (its blocks read what they show themselves).
 */
const SectionView = memo(
  SectionSheet,
  (a, b) => sameSection(a.section, b.section) && a.writing === b.writing && a.canEdit === b.canEdit && a.busy === b.busy && a.canUp === b.canUp && a.canDown === b.canDown && a.chapter === b.chapter && a.renaming === b.renaming,
);

/* ═══════════════ References and the statement on AI use ═══════════════ */

function ReferencesSheet() {
  const { t, setUi, handlers } = useTools();
  const { labels, canEdit } = useLayout();
  const { references } = useReview();
  const { displayCtx } = useNumbers();
  return (
    <article className="rp-sheet" id={anchors.references} tabIndex={-1} aria-label={labels.references}>
      <h2 className="rp-h rp-h--l1" translate="no">
        {labels.references}
      </h2>
      {references.length ? (
        <ol className="rp-refs" translate="no">
          {references.map(({ reference, n, cited }) => (
            <li key={reference.key} id={anchors.reference(reference.key)} tabIndex={-1} className="rp-refs__item">
              <span className="rp-refs__n num">[{n}]</span>
              <span className="grow">
                {reference.text.trim() ? <ReportMarkdown text={reference.text} ctx={displayCtx} handlers={handlers} inline /> : <Marked text="" />}
                {cited ? null : <span className="rp-refs__tag"> · {t.doc.uncited}</span>}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="rp-sheet__note">{t.doc.noReferences}</p>
      )}
      {canEdit ? (
        <div className="rp-sheet__foot">
          <LinkButton size="sm" onPress={() => setUi({ tab: "references", drawer: "panel" })}>
            {t.doc.references}
          </LinkButton>
        </div>
      ) : null}
    </article>
  );
}

/* ═══════════════ The document ═══════════════ */

/** Sections grouped into sheets: one per chapter (a level-1 heading and everything under it). */
function chaptersOf(sections: readonly Section[]): Section[][] {
  const out: Section[][] = [];
  for (const s of sections) {
    if (s.level === 1 || !out.length) out.push([s]);
    else out[out.length - 1]!.push(s);
  }
  return out;
}

/**
 * The report in the middle of the page: the cover, the front parts, one growing sheet per chapter, the references.
 * Real pagination belongs to the print view; the sheets only carry the report's font, spacing and margins.
 */
export const ReportDocument = memo(function ReportDocument({ writingIndex }: { writingIndex: number | null }) {
  const { t, doc, setRenaming } = useTools();
  const { report, sections, unsectioned, canEdit, busy, labels } = useLayout();
  const { renaming } = useMarks();
  const layout = report.header.layout;
  const paper = {
    "--rp-font": layout.font === "Arial" ? "Arial, Helvetica, sans-serif" : '"Times New Roman", Times, serif',
    "--rp-size": layout.size,
    "--rp-line": layout.line,
    "--rp-top": layout.top,
    "--rp-bottom": layout.bottom,
    "--rp-left": layout.left,
    "--rp-right": layout.right,
  } as CSSProperties;
  const addFirst = () => {
    const lang = report.header.language;
    let start = -1;
    const done = doc.edit((r) => {
      const placed = insertSection(r, sectionsOf(r).length, { level: 1, title: newHeadingTitle(lang, 1), numbered: true });
      start = sectionsOf(placed.report)[placed.index - 1]!.heading.start;
      return placed.report;
    });
    if (done && start >= 0) setRenaming(start);
  };
  return (
    <div className="rp-doc" style={paper} aria-label={t.doc.label}>
      <CoverSheet />
      {report.header.front.map((part) => (
        <FrontSheet key={part} part={part} />
      ))}
      {unsectioned.length ? (
        <article className="rp-sheet" aria-label={t.doc.preamble}>
          {unsectioned.map((b, i) => (
            <BlockView key={i} block={b} />
          ))}
          {canEdit ? <AddRow after={unsectioned[unsectioned.length - 1]!.start} /> : null}
        </article>
      ) : null}
      {chaptersOf(sections).map((chapter) => (
        <article key={chapter[0]!.index} className="rp-sheet">
          {chapter.map((s) => (
            <SectionView
              key={s.index}
              section={s}
              writing={writingIndex === s.index}
              canEdit={canEdit}
              busy={busy}
              canUp={canEdit && !!siblingOf(sections, s.index, -1)}
              canDown={canEdit && !!siblingOf(sections, s.index, 1)}
              chapter={labels.chapter}
              renaming={renaming === s.heading.start}
            />
          ))}
        </article>
      ))}
      {sections.length ? null : (
        <article className="rp-sheet">
          <EmptyState
            icon={PencilIcon}
            title={t.doc.noSections}
            description={canEdit ? t.doc.noSectionsText : undefined}
            compact
            actions={
              canEdit ? (
                <Button variant="primary" onPress={addFirst}>
                  <PlusIcon className="i" aria-hidden />
                  {t.contents.addChapter}
                </Button>
              ) : undefined
            }
          />
        </article>
      )}
      {/* The statement on AI use comes before the references, where the download prints it. */}
      {report.header.ai_statement?.trim() ? (
        <article className="rp-sheet rp-sheet--front" aria-label={labels.aiStatement}>
          <h3 className="rp-h rp-h--l2" translate="no">
            {labels.aiStatement}
          </h3>
          <div className="rp-prose" translate="no">
            {report.header.ai_statement.split(/\n{2,}/).map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        </article>
      ) : null}
      <ReferencesSheet />
      {canEdit && sections.length ? (
        <div className="rp-doc__foot">
          <Button variant="ghost" size="sm" onPress={addFirst}>
            <PlusIcon className="i" aria-hidden />
            {t.contents.addChapter}
          </Button>
        </div>
      ) : null}
    </div>
  );
});
