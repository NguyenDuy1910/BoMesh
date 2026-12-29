"use client";

import { Button, Dropdown, Header, Label, Separator } from "@heroui/react";
import { memo, useEffect, useLayoutEffect, useRef, useState, type Key } from "react";

import { IconButton } from "@/components/ui";
import {
  AlertIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  BoldIcon,
  BotIcon,
  CheckIcon,
  ExpandIcon,
  type IconComponent,
  ImageIcon,
  ItalicIcon,
  Link2Icon,
  ListIcon,
  MoreIcon,
  ParagraphIcon,
  PencilIcon,
  QuoteIcon,
  RefreshIcon,
  ShrinkIcon,
  TableIcon,
  TrashIcon,
  UndoIcon,
} from "@/components/ui/icons";
import { uiText } from "@/i18n/messages/ui";
import { useMessages } from "@/lib/i18n";

import { anchors, useDraft, useLayout, useMarks, useNumbers, useReview, useTools } from "./context";
import type { DisplayContext } from "./display";
import { FigureBox, FigureEditor } from "./Figure";
import {
  canMoveBlock,
  captionName,
  cleanName,
  deleteBlockAt,
  figureMarkdown,
  insertAfter,
  moveBlockAt,
  parseBlocks,
  renameMentions,
  replaceBlockAt,
  sameBlock,
  tableMarkdown,
  tableOf,
  type Block,
  type Language,
  type TableData,
} from "./model";
import { AutoTextArea, ReportMarkdown } from "./parts";
import { SLOT } from "./useReportDoc";

type NewKind = "paragraph" | "list" | "table" | "figure";
const NEW_KINDS: readonly { kind: NewKind; icon: IconComponent }[] = [
  { kind: "paragraph", icon: ParagraphIcon },
  { kind: "list", icon: ListIcon },
  { kind: "table", icon: TableIcon },
  { kind: "figure", icon: ImageIcon },
];

/** Adds a block after the block (or heading) that starts at `after` and opens its editor. */
export function useAddBlock(): (after: number | null, kind: NewKind) => void {
  const { doc, setEditing } = useTools();
  return (after, kind) => {
    if (kind === "paragraph") return doc.openNew(after);
    if (kind === "list") return doc.openNew(after, "- ");
    const markdownIn = (language: Language) => (kind === "table" ? tableMarkdown({ caption: null, name: null, rows: [["", ""], ["", ""]] }, language) : figureMarkdown({ caption: "", name: null, src: "" }));
    let start = -1;
    const done = doc.edit((r, at) => {
      const placed = insertAfter(r, after === null ? null : at, markdownIn(r.header.language));
      start = placed.start;
      return placed.report;
    }, after ?? 0);
    if (done && start >= 0) setEditing({ kind, start });
  };
}

/** Add paragraph · list · table · figure, as menu items. */
function AddItems() {
  const t = useTools().t.block;
  return (
    <Dropdown.Section>
      <Header>{t.add}</Header>
      {NEW_KINDS.map(({ kind, icon: Icon }) => (
        <Dropdown.Item key={kind} id={`add:${kind}`} textValue={t[kind]}>
          <Icon className="i" aria-hidden />
          <Label>{t[kind]}</Label>
        </Dropdown.Item>
      ))}
    </Dropdown.Section>
  );
}

const ASSIST = ["rewrite", "shorten", "expand", "cite"] as const;
const ASSIST_ICON: Record<(typeof ASSIST)[number], IconComponent> = { rewrite: RefreshIcon, shorten: ShrinkIcon, expand: ExpandIcon, cite: QuoteIcon };

/**
 * ⋯ of a block, the one place its actions live so nothing floats over the text: Edit (`onEdit`, when it is shown
 * rather than being edited), a paragraph's assistant actions (ReviseArtifact `Paragraph: N.B` + `Action:`), move, add
 * below, delete (Undo).
 */
export function BlockMenu({ start, paragraph }: { start: number; paragraph?: boolean }) {
  const { blocks, busy } = useLayout();
  return <BlockTools start={start} paragraph={paragraph} canUp={canMoveBlock(blocks, start, -1)} canDown={canMoveBlock(blocks, start, 1)} busy={busy} />;
}

/** The menu itself: everything it shows comes in as plain values, so a block that did not change is not drawn again. */
function BlockTools({ start, onEdit, paragraph, className, canUp, canDown, busy }: { start: number; onEdit?: () => void; paragraph?: boolean; className?: string; canUp: boolean; canDown: boolean; busy: boolean }) {
  const { t, doc, assist, removeWithUndo } = useTools();
  const add = useAddBlock();
  const onAction = (key: Key) => {
    const k = String(key);
    if (k === "edit") onEdit?.();
    else if (k.startsWith("ai:")) assist(start, k.slice(3) as (typeof ASSIST)[number]);
    else if (k === "up" || k === "down") doc.edit((r, at) => moveBlockAt(r, at, k === "up" ? -1 : 1).report, start);
    else if (k === "delete") removeWithUndo(t.block.deleted, (r, at) => deleteBlockAt(r, at), start);
    else if (k.startsWith("add:")) add(start, k.slice(4) as NewKind);
  };
  const disabled = [...(canUp ? [] : ["up"]), ...(canDown ? [] : ["down"]), ...(busy ? ASSIST.map((a) => `ai:${a}`) : [])];
  return (
    <Dropdown>
      <IconButton icon={MoreIcon} tip={t.block.tools} size="sm" showTip={false} className={className} />
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={t.block.tools} onAction={onAction} disabledKeys={disabled}>
          {onEdit ? (
            <Dropdown.Item id="edit" textValue={t.block.edit}>
              <PencilIcon className="i" aria-hidden />
              <Label>{t.block.edit}</Label>
            </Dropdown.Item>
          ) : null}
          {paragraph ? (
            <Dropdown.Section>
              <Header>{t.block.assistant}</Header>
              {ASSIST.map((action) => {
                const Icon = ASSIST_ICON[action];
                return (
                  <Dropdown.Item key={action} id={`ai:${action}`} textValue={t.block[action]}>
                    <Icon className="i" aria-hidden />
                    <Label>{t.block[action]}</Label>
                  </Dropdown.Item>
                );
              })}
            </Dropdown.Section>
          ) : null}
          {onEdit || paragraph ? <Separator /> : null}
          <Dropdown.Item id="up" textValue={t.block.moveUp}>
            <ArrowUpIcon className="i" aria-hidden />
            <Label>{t.block.moveUp}</Label>
          </Dropdown.Item>
          <Dropdown.Item id="down" textValue={t.block.moveDown}>
            <ArrowDownIcon className="i" aria-hidden />
            <Label>{t.block.moveDown}</Label>
          </Dropdown.Item>
          <Separator />
          <AddItems />
          <Separator />
          <Dropdown.Item id="delete" textValue={t.block.delete} variant="danger">
            <TrashIcon className="i" aria-hidden />
            <Label>{t.block.delete}</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** The row of add buttons under a section's own text (and under an empty heading). */
export const AddRow = memo(function AddRow({ after }: { after: number | null }) {
  const t = useTools().t.block;
  const add = useAddBlock();
  return (
    <div className="rp-add" role="group" aria-label={t.add}>
      {NEW_KINDS.map(({ kind, icon: Icon }) => (
        <Button key={kind} size="sm" variant="ghost" className="rp-add__btn" onPress={() => add(after, kind)}>
          <Icon className="i i-sm" aria-hidden />
          {t[kind]}
        </Button>
      ))}
    </div>
  );
});

/* ═══════════════ The text editor (paragraph, list, code) ═══════════════ */

/**
 * The open block's Markdown source in a text area as tall as its text. What is typed goes straight into the report's
 * working copy (`doc.type`), so it is saved with the next pause and survives anything else that happens on the page.
 */
function TextEditor({ start }: { start: number }) {
  const { t, doc } = useTools();
  const { references, numbering } = useReview();
  const { labels } = useLayout();
  const ui = useMessages(uiText);
  const area = useRef<HTMLTextAreaElement>(null);
  /** The selection to set once the text area holds the text just inserted. */
  const select = useRef<[number, number] | null>(null);
  const draft = useDraft();

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollIntoView({ block: "nearest" });
  }, []);
  useLayoutEffect(() => {
    const el = area.current;
    const range = select.current;
    if (!range || !el) return;
    select.current = null;
    /* An insertion picked from a menu (citation, cross-reference) arrives while the open menu still holds the rest of
       the page inert: the text area can't take focus yet, and the browser drops its selection when the menu closes.
       The caret is placed once the text area can be used again. */
    let frame = 0;
    let waited = 0;
    const place = () => {
      if (el.closest("[inert]") && waited++ < 120) {
        frame = requestAnimationFrame(place);
        return;
      }
      el.focus({ preventScroll: true });
      el.setSelectionRange(range[0], range[1]);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [draft]);

  /** Replaces the selection; the caret lands `back` characters before the end of what was put in. */
  const put = (text: string, back = 0, keepSelected = false) => {
    const el = area.current;
    const from = el?.selectionStart ?? draft.length;
    const to = el?.selectionEnd ?? draft.length;
    const caret = from + text.length - back;
    select.current = keepSelected ? [from + back, caret] : [caret, caret];
    doc.type(draft.slice(0, from) + text + draft.slice(to));
  };
  /** Wraps the selection in `mark` (bold, italic); with nothing selected the caret sits between the marks. */
  const wrap = (mark: string) => {
    const el = area.current;
    const chosen = draft.slice(el?.selectionStart ?? draft.length, el?.selectionEnd ?? draft.length);
    put(`${mark}${chosen}${mark}`, mark.length, !!chosen);
  };
  const named = [...numbering.captions];
  const typed = parseBlocks(draft);

  return (
    <div className="rp-edit" id={anchors.block(start)}>
      <div className="rp-edit__bar" role="toolbar" aria-label={t.block.formatting}>
        <IconButton icon={BoldIcon} tip={t.block.bold} size="sm" onPress={() => wrap("**")} />
        <IconButton icon={ItalicIcon} tip={t.block.italic} size="sm" onPress={() => wrap("*")} />
        <Dropdown>
          <Button size="sm" variant="ghost" className="rp-tool">
            <QuoteIcon className="i" aria-hidden />
            {t.block.citation}
          </Button>
          <Dropdown.Popover placement="bottom start" className="rp-picker">
            <Dropdown.Menu aria-label={t.block.citation} onAction={(key) => put(`[@${String(key)}]`)}>
              {references.length ? (
                references.map(({ reference, n }) => (
                  <Dropdown.Item key={reference.key} id={reference.key} textValue={reference.text || reference.key}>
                    <span className="rp-picker__n num" aria-hidden>
                      [{n}]
                    </span>
                    <Label className="rp-picker__text" translate="no">
                      {reference.text || reference.key}
                    </Label>
                  </Dropdown.Item>
                ))
              ) : (
                <Dropdown.Item id="-" isDisabled textValue={t.block.noReferences}>
                  <Label>{t.block.noReferences}</Label>
                </Dropdown.Item>
              )}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
        <Dropdown>
          <Button size="sm" variant="ghost" className="rp-tool" aria-label={t.block.crossrefTip}>
            <Link2Icon className="i" aria-hidden />
            {t.block.crossref}
          </Button>
          <Dropdown.Popover placement="bottom start" className="rp-picker">
            <Dropdown.Menu aria-label={t.block.crossrefTip} onAction={(key) => put(`[#${String(key)}]`)}>
              {named.length ? (
                named.map(([name, label]) => (
                  <Dropdown.Item key={name} id={name} textValue={label}>
                    <Label translate="no">{label}</Label>
                    <span className="rp-picker__name muted" translate="no">
                      {name}
                    </span>
                  </Dropdown.Item>
                ))
              ) : (
                <Dropdown.Item id="-" isDisabled textValue={t.block.noCaptions}>
                  <Label>{t.block.noCaptions}</Label>
                </Dropdown.Item>
              )}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
        <Button size="sm" variant="ghost" className="rp-tool" aria-label={t.block.gapTip} onPress={() => put(`[${labels.gap}: ]`, 1)}>
          <AlertIcon className="i" aria-hidden />
          {t.block.gap}
        </Button>
        <span className="grow" />
        <BlockMenu start={start} paragraph={typed.length === 1 && typed[0]!.kind === "paragraph"} />
        <Button size="sm" variant="primary" onPress={() => void doc.close()}>
          <CheckIcon className="i" aria-hidden />
          {ui.done}
        </Button>
      </div>
      <AutoTextArea
        ref={area}
        className="rp-edit__area"
        aria-label={t.block.source}
        value={draft}
        translate="no"
        spellCheck
        rows={1}
        onText={doc.type}
        onKeyDown={(e) => {
          const mod = e.metaKey || e.ctrlKey;
          if (e.key === "Escape" || (mod && e.key === "Enter")) {
            e.preventDefault();
            void doc.close();
          } else if (mod && e.key.toLowerCase() === "b") {
            e.preventDefault();
            wrap("**");
          } else if (mod && e.key.toLowerCase() === "i") {
            e.preventDefault();
            wrap("*");
          }
        }}
      />
    </div>
  );
}

/* ═══════════════ The table editor ═══════════════ */

/**
 * Stores a figure's or a table's Markdown; a changed name takes along every `[#name]` that pointed to the old one
 * (unless another caption already holds the new name: then the sentences keep pointing where they did).
 */
export function useStoreCaptioned(block: Block): (markdown: string, rename?: { from: string | null; to: string | null }) => void {
  const { doc } = useTools();
  const { blocks } = useLayout();
  return (markdown, rename) => {
    doc.edit((r, at) => {
      const written = replaceBlockAt(r, at, markdown);
      if (!rename?.from || !rename.to || rename.from === rename.to) return written;
      const taken = blocks.some((b) => b.name === rename.to && b.start !== block.start);
      return taken ? written : renameMentions(written, rename.from, rename.to);
    }, block.start);
  };
}

function TableEditor({ block }: { block: Block }) {
  const { t, setEditing } = useTools();
  const { report, blocks } = useLayout();
  const ui = useMessages(uiText);
  const lang = report.header.language;
  const save = useStoreCaptioned(block);
  // The grid being typed: cell text is tidied when stored, so the fields keep their own copy while the editor is open.
  const [table, setTable] = useState<TableData>(() => tableOf(block));
  const [name, setName] = useState(table.name ?? "");
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus({ preventScroll: true }), []);

  /** A caption line is written only when there is a caption or a name to carry. */
  const written = (next: TableData) => tableMarkdown({ ...next, caption: next.caption?.trim() || next.name ? next.caption : null }, lang);
  const store = (next: TableData) => {
    setTable(next);
    save(written(next));
  };
  const setCell = (row: number, column: number, text: string) => store({ ...table, rows: table.rows.map((cells, i) => (i === row ? cells.map((c, j) => (j === column ? text : c)) : cells)) });
  const width = table.rows[0]?.length ?? 1;
  const commitName = (typed: string) => {
    const clean = cleanName(typed) || null;
    setName(clean ?? "");
    if (clean === table.name) return;
    const next = { ...table, name: clean };
    setTable(next);
    save(written(next), { from: table.name, to: clean });
  };
  const close = () => {
    // A captioned table gets a name, so a sentence can point to it.
    if (table.caption?.trim() && !table.name) commitName(captionName(table.caption, blocks.flatMap((b) => (b.name ? [b.name] : []))));
    setEditing(null);
  };


  return (
    <div className="rp-edit rp-edit--table" id={anchors.block(block.start)} onKeyDown={(e) => e.key === "Escape" && close()}>
      <div className="rp-edit__bar" role="toolbar" aria-label={t.block.table}>
        <Button size="sm" variant="ghost" className="rp-tool" onPress={() => store({ ...table, rows: [...table.rows, Array<string>(width).fill("")] })}>
          {t.table.addRow}
        </Button>
        <Button size="sm" variant="ghost" className="rp-tool" onPress={() => store({ ...table, rows: table.rows.map((cells) => [...cells, ""]) })}>
          {t.table.addColumn}
        </Button>
        <Button size="sm" variant="ghost" className="rp-tool" isDisabled={table.rows.length <= 2} onPress={() => store({ ...table, rows: table.rows.slice(0, -1) })}>
          {t.table.removeRow}
        </Button>
        <Button size="sm" variant="ghost" className="rp-tool" isDisabled={width <= 1} onPress={() => store({ ...table, rows: table.rows.map((cells) => cells.slice(0, -1)) })}>
          {t.table.removeColumn}
        </Button>
        <span className="grow" />
        <BlockMenu start={block.start} />
        <Button size="sm" variant="primary" onPress={close}>
          <CheckIcon className="i" aria-hidden />
          {ui.done}
        </Button>
      </div>
      <div className="rp-edit__fields">
        <label className="field grow">
          <span className="label">{t.table.caption}</span>
          <input ref={first} className="input" value={table.caption ?? ""} translate="no" onChange={(e) => store({ ...table, caption: e.target.value })} />
        </label>
        <label className="field rp-edit__name">
          <span className="label">{t.table.name}</span>
          <input className="input" value={name} translate="no" spellCheck={false} aria-describedby={`rp-name-${block.start}`} onChange={(e) => setName(e.target.value)} onBlur={(e) => commitName(e.target.value)} />
        </label>
      </div>
      <p className="description" id={`rp-name-${block.start}`}>
        {t.table.nameHint}
      </p>
      <div className="rp-grid" role="group" aria-label={t.table.grid}>
        <table>
          <tbody>
            {table.rows.map((cells, i) => (
              <tr key={i}>
                {cells.map((text, j) => (
                  <td key={j} className={i === 0 ? "is-head" : undefined}>
                    <input
                      className="rp-grid__cell"
                      value={text}
                      translate="no"
                      aria-label={i === 0 ? t.table.headerCell(j + 1) : t.table.cell({ row: i, column: j + 1 })}
                      onChange={(e) => setCell(i, j, e.target.value)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ═══════════════ A block as shown ═══════════════ */

/** The grid of a table block without its caption line. */
function gridOf(block: Block): string {
  if (block.caption == null) return block.text;
  const at = block.text.indexOf("\n");
  return at < 0 ? "" : block.text.slice(at + 1).replace(/^[ \t\r]*\n/, "");
}

/** Number and caption of a figure or table ("Hình 2.1. Sơ đồ ERD"); a missing caption is said in words. */
function Caption({ block, label, displayCtx, missing }: { block: Block; label: string | undefined; displayCtx: DisplayContext; missing: string }) {
  const { handlers } = useTools();
  return (
    <p className="rp-caption" translate="no">
      {label ? <span className="rp-caption__n">{label}. </span> : null}
      {block.caption ? <ReportMarkdown text={block.caption} ctx={displayCtx} handlers={handlers} inline /> : <span className="muted">{missing}</span>}
    </p>
  );
}

const BlockBody = memo(function BlockBody({ block, label, displayCtx }: { block: Block; label: string | undefined; displayCtx: DisplayContext }) {
  const { t, handlers } = useTools();
  if (block.kind === "code") {
    const lines = block.text.split("\n");
    const closed = lines.length > 1 && /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/.test(lines[lines.length - 1]!);
    return (
      <pre className="rp-code" translate="no">
        <code>{lines.slice(1, closed ? -1 : undefined).join("\n")}</code>
      </pre>
    );
  }
  if (block.kind === "table")
    return (
      <div className="rp-table">
        {block.caption != null ? <Caption block={block} label={label} displayCtx={displayCtx} missing={t.table.untitled} /> : null}
        <div className="rp-table__scroll" translate="no">
          <ReportMarkdown text={gridOf(block)} ctx={displayCtx} handlers={handlers} />
        </div>
      </div>
    );
  if (block.kind === "figure")
    return (
      <figure className="rp-figure">
        <FigureBox src={block.src ?? ""} alt={block.caption ?? ""} />
        <figcaption>
          <Caption block={block} label={label} displayCtx={displayCtx} missing={t.figure.untitled} />
        </figcaption>
      </figure>
    );
  return (
    <div className={block.kind === "list" ? "rp-prose rp-prose--list" : "rp-prose"} translate="no">
      <ReportMarkdown text={block.text} ctx={displayCtx} handlers={handlers} />
    </div>
  );
});

/** The mark on a paragraph the assistant just changed: keep it, or go back to the person's own. */
function SuggestionBar() {
  const { t, keepSuggestion, restoreMine } = useTools();
  return (
    <div className="rp-suggest" role="status">
      <BotIcon className="i i-sm" aria-hidden />
      <span className="grow">{t.block.suggested}</span>
      <Button size="sm" variant="primary" onPress={keepSuggestion}>
        <CheckIcon className="i" aria-hidden />
        {t.block.keep}
      </Button>
      <Button size="sm" variant="secondary" onPress={restoreMine}>
        <UndoIcon className="i" aria-hidden />
        {t.block.restoreMine}
      </Button>
    </div>
  );
}

/**
 * One block of the document: shown as it will read, opened for editing by a click (or its Edit button) — the text
 * editor for a paragraph, a list or code, the grid for a table, the caption and picture for a figure.
 */
export function BlockView({ block }: { block: Block }) {
  const { slot, canEdit, busy, blocks } = useLayout();
  const { editing, suggested } = useMarks();
  const { displayCtx, captionLabels } = useNumbers();
  if (block.text === SLOT && slot === block.start) return <TextEditor start={block.start} />;
  if (canEdit && editing?.start === block.start && editing.kind === block.kind) return block.kind === "table" ? <TableEditor key={block.start} block={block} /> : <FigureEditor key={block.start} block={block} />;
  return (
    <ShownBlock
      block={block}
      canEdit={canEdit}
      busy={busy}
      canUp={canEdit && canMoveBlock(blocks, block.start, -1)}
      canDown={canEdit && canMoveBlock(blocks, block.start, 1)}
      suggested={suggested === block.start}
      label={captionLabels.get(block.start)}
      displayCtx={displayCtx}
    />
  );
}

interface ShownBlockProps {
  block: Block;
  canEdit: boolean;
  busy: boolean;
  canUp: boolean;
  canDown: boolean;
  suggested: boolean;
  /** The caption's label ("Hình 2.1") of a figure or table. */
  label: string | undefined;
  displayCtx: DisplayContext;
}

function ShownBlockView({ block, canEdit, busy, canUp, canDown, suggested, label, displayCtx }: ShownBlockProps) {
  const { doc, setEditing, t } = useTools();
  const open = () => {
    if (block.kind === "table" || block.kind === "figure") {
      doc.close();
      setEditing({ kind: block.kind, start: block.start });
    } else {
      setEditing(null);
      doc.open(block.start);
    }
  };
  return (
    <div className={`rp-block${suggested ? " is-suggested" : ""}`} id={anchors.block(block.start)} tabIndex={-1}>
      {/* In the sheet's margin, so the block's actions never cover text. */}
      {canEdit ? <BlockTools start={block.start} onEdit={open} paragraph={block.kind === "paragraph"} className="rp-block__more" canUp={canUp} canDown={canDown} busy={busy} /> : null}
      <div
        className={canEdit ? "rp-block__body is-editable" : "rp-block__body"}
        title={canEdit ? t.block.editHint : undefined}
        onClick={
          canEdit
            ? (e) => {
                // A click on a citation, a link or selected text is not a wish to edit.
                const target = e.target;
                if ((target instanceof Element && target.closest("a, button")) || !document.getSelection()?.isCollapsed) return;
                open();
              }
            : undefined
        }
      >
        <BlockBody block={block} label={label} displayCtx={displayCtx} />
      </div>
      {suggested ? <SuggestionBar /> : null}
    </div>
  );
}

/**
 * A block as it reads. It is drawn from its own text and a few plain values and reads nothing of the page but its
 * tools, so it is drawn again only when it changed itself — not for a key typed elsewhere, nor for an edit elsewhere.
 */
const ShownBlock = memo(
  ShownBlockView,
  (a, b) => sameBlock(a.block, b.block) && a.canEdit === b.canEdit && a.busy === b.busy && a.canUp === b.canUp && a.canDown === b.canDown && a.suggested === b.suggested && a.label === b.label && a.displayCtx === b.displayCtx,
);
