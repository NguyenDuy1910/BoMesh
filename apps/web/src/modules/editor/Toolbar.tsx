"use client";

import { Button, Dropdown, Label, Separator } from "@heroui/react";
import { redo, undo } from "prosemirror-history";
import type { Command } from "prosemirror-state";
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow } from "prosemirror-tables";
import type { ReactNode } from "react";

import { IconButton } from "@/components/ui";
import {
  AlertIcon,
  BoldIcon,
  CheckIcon,
  ChevronDownIcon,
  CodeIcon,
  FormulaIcon,
  type IconComponent,
  ImageIcon,
  ItalicIcon,
  Link2Icon,
  ListIcon,
  ListOrderedIcon,
  MoreIcon,
  PlusIcon,
  QuillIcon,
  QuoteIcon,
  RedoIcon,
  TableIcon,
  UndoIcon,
} from "@/components/ui/icons";

import { BlockItems, useBlockAction } from "./BlockMenu";
import { blockAt, deleteBlock, insertBlock, insertFormula, insertGap, setStyle, toggleEm, toggleList, toggleStrong, type Style } from "./commands";
import { fmtKeys } from "./keys";
import { TextMenu } from "./TextMenu";
import { useEditorUi, type EditorHandle } from "./useDocumentEditor";

const STYLES = ["paragraph", "h1", "h2", "h3"] as const;

/** Everything that can be put into the text, by the name the menus give it. */
export type Insertion = "table" | "figure" | "formula" | "citation" | "crossref" | "gap" | "code";
export const INSERTIONS: readonly { key: Insertion; icon: IconComponent }[] = [
  { key: "table", icon: TableIcon },
  { key: "figure", icon: ImageIcon },
  { key: "formula", icon: FormulaIcon },
  { key: "citation", icon: QuoteIcon },
  { key: "crossref", icon: Link2Icon },
  { key: "gap", icon: AlertIcon },
  { key: "code", icon: CodeIcon },
];

export function insertInto(editor: EditorHandle, key: Insertion): void {
  const { controller, config } = editor;
  if (key === "citation" || key === "crossref") return editor.setPicking(key);
  controller.run(key === "formula" ? insertFormula : key === "gap" ? insertGap(config.words.gap) : insertBlock(key));
}

/** What a document of this kind can hold: citations need a reference list. */
export const insertionsOf = (editor: EditorHandle) => INSERTIONS.filter(({ key }) => key !== "citation" || editor.config.references !== null);

function StyleMenu({ editor }: { editor: EditorHandle }) {
  const { controller, t } = editor;
  const style = useEditorUi(controller, (ui) => ui.caret.style);
  return (
    <TextMenu
      label={t.style.label}
      placement="bottom start"
      onAction={(key) => controller.run(setStyle(key as Exclude<Style, "other">))}
      trigger={
        <Button size="sm" variant="ghost" className="ed-tool ed-tool--style" aria-label={`${t.style.label}: ${t.style[style]}`} isDisabled={style === "other"}>
          <span className="truncate">{t.style[style]}</span>
          <ChevronDownIcon className="i i-xs" aria-hidden />
        </Button>
      }
    >
          {STYLES.map((s, i) => (
            <Dropdown.Item key={s} id={s} textValue={t.style[s]}>
              <Label className={`ed-style ed-style--${s}`}>{t.style[s]}</Label>
              {s === style ? <CheckIcon className="i i-sm" aria-hidden /> : <span className="ed-key">{fmtKeys(`Alt+Mod+${i}`)}</span>}
            </Dropdown.Item>
          ))}
    </TextMenu>
  );
}

function Toggle({ editor, icon, tip, on, command }: { editor: EditorHandle; icon: IconComponent; tip: string; on: boolean; command: Command }) {
  return <IconButton icon={icon} tip={tip} size="sm" className={on ? "ed-tool is-on" : "ed-tool"} ariaPressed={on} onPress={() => editor.controller.run(command)} />;
}

function TableTools({ editor }: { editor: EditorHandle }) {
  const { controller, t } = editor;
  if (!useEditorUi(controller, (ui) => ui.caret.table)) return null;
  const act: Record<string, () => void> = {
    addRow: () => controller.run(addRowAfter),
    addColumn: () => controller.run(addColumnAfter),
    deleteRow: () => controller.run(deleteRow),
    deleteColumn: () => controller.run(deleteColumn),
    deleteTable: () => {
      const here = blockAt(controller.now);
      if (here) controller.run(deleteBlock(here.pos));
    },
  };
  return (
    <TextMenu
      label={t.table.label}
      placement="bottom start"
      onAction={(key) => act[key]?.()}
      trigger={
        <Button size="sm" variant="ghost" className="ed-tool">
          <TableIcon className="i" aria-hidden />
          {t.table.label}
          <ChevronDownIcon className="i i-xs" aria-hidden />
        </Button>
      }
    >
          <Dropdown.Item id="addRow" textValue={t.table.addRow}>
            <Label>{t.table.addRow}</Label>
          </Dropdown.Item>
          <Dropdown.Item id="addColumn" textValue={t.table.addColumn}>
            <Label>{t.table.addColumn}</Label>
          </Dropdown.Item>
          <Separator />
          <Dropdown.Item id="deleteRow" textValue={t.table.deleteRow}>
            <Label>{t.table.deleteRow}</Label>
          </Dropdown.Item>
          <Dropdown.Item id="deleteColumn" textValue={t.table.deleteColumn}>
            <Label>{t.table.deleteColumn}</Label>
          </Dropdown.Item>
          <Dropdown.Item id="deleteTable" textValue={t.table.deleteTable} variant="danger">
            <Label>{t.table.deleteTable}</Label>
          </Dropdown.Item>
    </TextMenu>
  );
}

function BlockTools({ editor }: { editor: EditorHandle }) {
  const { controller, t } = editor;
  const act = useBlockAction(editor);
  // The menu is about the block the caret is in when it opens.
  useEditorUi(controller, (ui) => ui.caret.block);
  const here = blockAt(controller.now);
  return (
    <TextMenu
      label={t.blockMenu}
      placement="bottom end"
      trigger={<IconButton icon={MoreIcon} tip={t.blockMenu} size="sm" className="ed-tool" />}
      onAction={(key) => {
        const at = blockAt(controller.now);
        if (at) act(key, at.pos);
      }}
    >
          {BlockItems({ editor, node: here?.node ?? null })}
    </TextMenu>
  );
}

/**
 * The one row of tools over the document: how the text looks, what goes into it, and the assistant. `children` is the
 * page's own end of the row (how saving stands, the side columns).
 */
export function EditorToolbar({ editor, children }: { editor: EditorHandle; children?: ReactNode }) {
  const { controller, t, assistant } = editor;
  const caret = useEditorUi(controller, (ui) => ui.caret);
  const editable = useEditorUi(controller, (ui) => ui.editable);
  return (
    <div className="ed-bar">
      {editable ? (
        <div className="ed-bar__tools" role="toolbar" aria-label={t.toolbar}>
          <StyleMenu editor={editor} />
          <span className="ed-bar__gap" />
          <Toggle editor={editor} icon={BoldIcon} tip={`${t.bold} (${fmtKeys("Mod+B")})`} on={caret.strong} command={toggleStrong} />
          <Toggle editor={editor} icon={ItalicIcon} tip={`${t.italic} (${fmtKeys("Mod+I")})`} on={caret.em} command={toggleEm} />
          <Toggle editor={editor} icon={ListIcon} tip={t.bulletList} on={caret.list === "bullet"} command={toggleList("bullet")} />
          <Toggle editor={editor} icon={ListOrderedIcon} tip={t.orderedList} on={caret.list === "ordered"} command={toggleList("ordered")} />
          <span className="ed-bar__gap" />
          <TextMenu
            label={t.insert}
            placement="bottom start"
            onAction={(key) => insertInto(editor, key as Insertion)}
            trigger={
              <Button size="sm" variant="ghost" className="ed-tool">
                <PlusIcon className="i" aria-hidden />
                {t.insert}
              </Button>
            }
          >
                {insertionsOf(editor).map(({ key, icon: Icon }) => (
                  <Dropdown.Item key={key} id={key} textValue={t.put[key]}>
                    <Icon className="i" aria-hidden />
                    <Label>{t.put[key]}</Label>
                  </Dropdown.Item>
                ))}
          </TextMenu>
          <TableTools editor={editor} />
          <BlockTools editor={editor} />
          <span className="ed-bar__gap" />
          <IconButton icon={UndoIcon} tip={`${t.undo} (${fmtKeys("Mod+Z")})`} size="sm" className="ed-tool" isDisabled={!caret.canUndo} onPress={() => controller.run(undo)} />
          <IconButton icon={RedoIcon} tip={`${t.redo} (${fmtKeys("Shift+Mod+Z")})`} size="sm" className="ed-tool" isDisabled={!caret.canRedo} onPress={() => controller.run(redo)} />
        </div>
      ) : (
        <span className="grow" />
      )}
      <div className="ed-bar__end">
        {children}
        {assistant ? (
          <Button size="sm" variant="secondary" className="ed-bar__ask" aria-label={t.assist.open} aria-keyshortcuts="Meta+J" onPress={() => assistant.open()}>
            <QuillIcon className="i" aria-hidden />
            <span className="ed-bar__word">{t.assist.open}</span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
