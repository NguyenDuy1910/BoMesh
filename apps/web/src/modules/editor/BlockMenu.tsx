"use client";

import { Dropdown, Label, Separator } from "@heroui/react";
import type { Node as PMNode } from "prosemirror-model";
import { useEffect, useRef, useState } from "react";

import { IconButton } from "@/components/ui";
import { ArrowDownIcon, ArrowUpIcon, CopyIcon, CornerDownRightIcon, HashIcon, MoreIcon, PlusIcon, QuillIcon, TrashIcon } from "@/components/ui/icons";

import { addSection, deleteBlock, duplicateBlock, moveBlock, toggleNumbered } from "./commands";
import { isAppendixTitle } from "./grammar";
import { schema } from "./schema";
import { sectionTarget } from "./suggestion";
import { TextMenu } from "./TextMenu";
import { useEditorUi, type EditorHandle } from "./useDocumentEditor";

const isHeading = (node: PMNode | null) => node?.type === schema.nodes.heading;

/** Runs an item of the block menu on the block at `pos`. */
export function useBlockAction(editor: EditorHandle): (key: string, pos: number) => void {
  const { controller, assistant } = editor;
  return (key, pos) => {
    const node = controller.now.doc.nodeAt(pos);
    if (!node) return;
    if (key === "ask") {
      if (!isHeading(node)) return assistant?.open({ target: { kind: node.type === schema.nodes.paragraph && !node.content.size ? "place" : "blocks", from: pos, to: pos + node.nodeSize } });
      const target = sectionTarget(controller.now.doc, pos);
      return target.from === target.to || target.kind === "place" ? writeSection(editor, pos) : assistant?.open({ target, section: true });
    }
    if (key === "up" || key === "down") controller.run(moveBlock(key === "up" ? -1 : 1, pos));
    else if (key === "duplicate") controller.run(duplicateBlock(pos));
    else if (key === "below" || key === "child") controller.run(addSection(pos, key === "child"));
    else if (key === "number") controller.run(toggleNumbered(pos));
    else if (key === "delete") controller.run(deleteBlock(pos));
  };
}

/** The assistant writes a section that has no text yet, at its empty line (added when a heading stands alone). */
export function writeSection(editor: EditorHandle, headingPos: number): void {
  const { controller, assistant } = editor;
  const heading = controller.now.doc.nodeAt(headingPos);
  if (!heading || !assistant) return;
  const at = headingPos + heading.nodeSize;
  const below = controller.now.doc.nodeAt(at);
  if (!(below?.type === schema.nodes.paragraph && !below.content.size)) controller.run((state, dispatch) => (dispatch?.(state.tr.insert(at, schema.nodes.paragraph.create()).setMeta("addToHistory", false)), true));
  assistant.open({ target: { kind: "place", from: at, to: at + 2 }, section: true, action: "CONTINUE" });
}

/** The items for one block; a heading's are about its section. */
export function BlockItems({ editor, node }: { editor: EditorHandle; node: PMNode | null }) {
  const { t, assistant } = editor;
  const heading = isHeading(node);
  const level = heading ? (node!.attrs.level as number) : 0;
  const item = (id: string, text: string, Icon: typeof ArrowUpIcon, danger = false) => (
    <Dropdown.Item key={id} id={id} textValue={text} variant={danger ? "danger" : undefined}>
      <Icon className="i" aria-hidden />
      <Label>{text}</Label>
    </Dropdown.Item>
  );
  return (
    <>
      {assistant ? item("ask", heading ? t.block.askSection : t.block.ask, QuillIcon) : null}
      {assistant ? <Separator /> : null}
      {item("up", t.block.up, ArrowUpIcon)}
      {item("down", t.block.down, ArrowDownIcon)}
      {heading ? item("below", level === 1 ? t.block.addChapter : t.block.addBelow, PlusIcon) : item("duplicate", t.block.duplicate, CopyIcon)}
      {heading && level < 3 ? item("child", t.block.addChild, CornerDownRightIcon) : null}
      {heading && !(level === 1 && isAppendixTitle(node!.textContent)) ? item("number", node!.attrs.numbered ? t.block.numberOff : t.block.numberOn, HashIcon) : null}
      <Separator />
      {item("delete", heading ? t.block.deleteSection : t.block.delete, TrashIcon, true)}
    </>
  );
}

/** The ⋯ in the margin beside the block under the pointer: one for the whole document. */
export function BlockHandle({ editor, root }: { editor: EditorHandle; root: React.RefObject<HTMLDivElement | null> }) {
  const { controller, t } = editor;
  const act = useBlockAction(editor);
  const [at, setAt] = useState<{ pos: number; top: number; left: number } | null>(null);
  const [open, setOpen] = useState(false);
  const held = useRef(false);
  held.current = open;
  const quiet = useEditorUi(controller, (ui) => !ui.editable || !!ui.suggestion);
  const layout = useEditorUi(controller, (ui) => ui.layout);

  // The block it stood beside may have moved or gone.
  useEffect(() => {
    if (!held.current) setAt(null);
  }, [layout]);

  useEffect(() => {
    const el = root.current;
    if (!el || quiet) return setAt(null);
    let frame = 0;
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch" || held.current || frame) return;
      const y = event.clientY;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const view = controller.view;
        if (!view) return;
        const box = view.dom.getBoundingClientRect();
        const style = getComputedStyle(view.dom);
        const left = box.left + parseFloat(style.paddingLeft);
        const found = view.posAtCoords({ left: left + 4, top: y });
        if (!found) return setAt(null);
        const $pos = view.state.doc.resolve(found.inside >= 0 ? found.inside : found.pos);
        const pos = $pos.depth ? $pos.before(1) : $pos.pos;
        const dom = view.nodeDOM(pos);
        if (!(dom instanceof HTMLElement)) return setAt(null);
        const rect = dom.getBoundingClientRect();
        if (y < rect.top - 6 || y > rect.bottom + 6) return setAt(null);
        const line = parseFloat(getComputedStyle(dom).lineHeight) || 24;
        const outer = el.getBoundingClientRect();
        const top = rect.top - outer.top + (Math.min(line, rect.height) - 28) / 2 + parseFloat(getComputedStyle(dom).paddingTop);
        setAt((now) => (now && now.pos === pos && Math.abs(now.top - top) < 1 ? now : { pos, top, left: left - outer.left - 36 }));
      });
    };
    const leave = () => !held.current && setAt(null);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
    };
  }, [controller, root, quiet]);

  if (!at) return null;
  return (
    <div className="ed-handle" style={{ top: at.top, left: Math.max(2, at.left) }}>
      <TextMenu label={t.blockMenu} placement="bottom start" isOpen={open} onOpenChange={setOpen} onAction={(key) => act(key, at.pos)} trigger={<IconButton icon={MoreIcon} tip={t.blockMenu} size="sm" showTip={false} />}>
        {BlockItems({ editor, node: controller.now.doc.nodeAt(at.pos) })}
      </TextMenu>
    </div>
  );
}
