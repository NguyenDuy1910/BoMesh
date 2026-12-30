"use client";

import "katex/dist/katex.min.css";

import { NodeSelection } from "prosemirror-state";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { AssistantBox } from "./Assistant";
import { BlockHandle } from "./BlockMenu";
import type { FigureView } from "./controller";
import { AtomCard, InsertPicker, SelectionBar, SlashMenu } from "./Floating";
import { suggestionIn } from "./suggestion";
import { useEditorUi, type EditorHandle } from "./useDocumentEditor";

/**
 * The document's text, typed where it stands, with what floats by it. The look (font, margins, sheets) is the page's:
 * `className` goes on the text's own element.
 */
export function EditorSurface({ editor, label, className, language }: { editor: EditorHandle; label: string; className?: string; language?: string }) {
  const { controller } = editor;
  const root = useRef<HTMLDivElement>(null);
  const place = useRef<HTMLDivElement>(null);
  const latest = useRef(editor);
  latest.current = editor;

  useEffect(() => {
    const el = place.current;
    if (!el) return;
    controller.mount(el, { class: "ed-text", role: "textbox", "aria-multiline": "true", "aria-label": label, translate: "no", ...(language ? { lang: language } : {}) });
    return () => controller.unmount();
    // Mounted once: what changes later goes through the controller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller]);

  // Keys that belong to the assistant, wherever the caret is in the text.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const key = (event: KeyboardEvent) => {
      const { assistant } = latest.current;
      if (!assistant || event.isComposing) return;
      const open = suggestionIn(controller.now);
      const mod = event.metaKey || event.ctrlKey;
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "j") {
        event.preventDefault();
        assistant.open();
      } else if (open && event.key === "Escape") {
        event.preventDefault();
        assistant.close();
      } else if (open?.nodes && mod && event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        assistant.accept();
      }
    };
    // Before the text's own keys: ⌘↵ takes the proposal, it does not break a line.
    el.addEventListener("keydown", key, true);
    return () => el.removeEventListener("keydown", key, true);
  }, [controller]);

  return (
    <div className="ed" ref={root}>
      <div ref={place} className={className} />
      <Figures editor={editor} />
      <BlockHandle editor={editor} root={root} />
      <SelectionBar editor={editor} root={root} />
      <SlashMenu editor={editor} root={root} />
      <InsertPicker editor={editor} root={root} />
      <AtomCard editor={editor} root={root} />
      <AssistantBox editor={editor} />
    </div>
  );
}

function Figures({ editor }: { editor: EditorHandle }) {
  const { controller } = editor;
  const figures = useSyncExternalStore(controller.subscribe, controller.getFigures, controller.getFigures);
  return figures.map((figure) => createPortal(<Figure editor={editor} figure={figure} />, figure.el, String(figure.id)));
}

function Figure({ editor, figure }: { editor: EditorHandle; figure: FigureView }) {
  const { controller, config } = editor;
  const editable = useEditorUi(controller, (ui) => ui.editable);
  const onChange = (src: string) => {
    const pos = figure.getPos();
    if (pos === undefined) return;
    controller.run((state, dispatch) => {
      const tr = state.tr.setNodeAttribute(pos, "src", src);
      dispatch?.(tr.setSelection(NodeSelection.create(tr.doc, pos)));
      return true;
    });
  };
  return config.renderFigure({ src: figure.node.attrs.src as string, caption: figure.node.firstChild!.textContent, editable, selected: figure.selected, onChange });
}
