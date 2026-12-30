"use client";

import { Button } from "@heroui/react";
import { NodeSelection } from "prosemirror-state";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";

import { IconButton } from "@/components/ui";
import { BoldIcon, HeadingIcon, type IconComponent, ItalicIcon, Link2Icon, ListIcon, ListOrderedIcon, QuillIcon, QuoteIcon, TrashIcon } from "@/components/ui/icons";

import { insertBlock, insertCitation, insertCrossReference, toggleEm, toggleStrong, type NewBlock } from "./commands";
import { unaccented } from "./grammar";
import { fmtKeys } from "./keys";
import { insertInto, insertionsOf, type Insertion } from "./Toolbar";
import { useEditorUi, type AssistAction, type EditorHandle } from "./useDocumentEditor";

type Root = RefObject<HTMLDivElement | null>;

/**
 * Where a small panel goes by a place in the text: under it, or over it, kept inside the editor's width. It stands in
 * the page beside the text, so it scrolls with it.
 */
function usePlace(editor: EditorHandle, root: Root, range: { from: number; to: number } | null, side: "above" | "below"): { ref: RefObject<HTMLDivElement | null>; style: CSSProperties } {
  const { controller } = editor;
  const layout = useEditorUi(controller, (ui) => ui.layout);
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ opacity: 0, top: 0, left: 0 });
  const from = range?.from ?? -1;
  const to = range?.to ?? -1;
  useLayoutEffect(() => {
    const view = controller.view;
    const outer = root.current?.getBoundingClientRect();
    const own = ref.current;
    if (from < 0 || !view || !outer || !own) return;
    const size = view.state.doc.content.size;
    const start = view.coordsAtPos(Math.min(from, size));
    const end = view.coordsAtPos(Math.min(to, size), -1);
    const [width, height] = [own.offsetWidth, own.offsetHeight];
    const oneLine = Math.abs(start.top - end.top) < 4;
    const middle = side === "above" && oneLine ? (start.left + end.left) / 2 - width / 2 : start.left;
    const left = Math.max(4, Math.min(middle - outer.left, outer.width - width - 4));
    // On the side asked for when the screen has room there, else on the other one.
    const roomAbove = start.top - height - 8 > 64;
    const roomBelow = end.bottom + height + 6 < window.innerHeight - 8;
    const above = side === "above" ? roomAbove : !roomBelow && roomAbove;
    setStyle({ left, top: above ? start.top - outer.top - height - 8 : end.bottom - outer.top + 6 });
  }, [controller, root, from, to, side, layout]);
  return { ref, style };
}

/* ═══════════════ Over selected words ═══════════════ */

const QUICK: readonly (keyof EditorHandle["t"]["assist"]["short"])[] = ["IMPROVE", "SHORTEN", "EXPAND"];

export function SelectionBar({ editor, root }: { editor: EditorHandle; root: Root }) {
  const { controller, assistant, t } = editor;
  const chosen = useEditorUi(controller, (ui) => (ui.editable && !ui.suggestion ? ui.selection : null));
  const caret = useEditorUi(controller, (ui) => ui.caret);
  // It comes once the words are chosen, not while they are being chosen.
  const [pressing, setPressing] = useState(false);
  useEffect(() => {
    const dom = root.current;
    if (!dom) return;
    const down = (event: PointerEvent) => !(event.target as Element).closest(".ed-float") && setPressing(true);
    const up = () => setPressing(false);
    dom.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      dom.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [root]);
  const shown = chosen && !pressing ? chosen : null;
  const { ref, style } = usePlace(editor, root, shown, "above");
  if (!shown) return null;
  return (
    // Pressing a tool must not take the selection away from the words.
    <div ref={ref} className="ed-float ed-pick" style={style} role="toolbar" aria-label={t.toolbar} onMouseDown={(e) => e.preventDefault()}>
      {assistant ? (
        <>
          <Button size="sm" variant="ghost" className="ed-pick__ask" onPress={() => assistant.open()}>
            <QuillIcon className="i" aria-hidden />
            {t.assist.selection}
          </Button>
          {QUICK.map((action) => (
            <Button key={action} size="sm" variant="ghost" className="ed-pick__quick" onPress={() => assistant.open({ action: action as AssistAction })}>
              {t.assist.short[action]}
            </Button>
          ))}
          <span className="ed-bar__gap" />
        </>
      ) : null}
      <IconButton icon={BoldIcon} tip={t.bold} size="sm" showTip={false} className={caret.strong ? "ed-tool is-on" : "ed-tool"} ariaPressed={caret.strong} onPress={() => controller.run(toggleStrong)} />
      <IconButton icon={ItalicIcon} tip={t.italic} size="sm" showTip={false} className={caret.em ? "ed-tool is-on" : "ed-tool"} ariaPressed={caret.em} onPress={() => controller.run(toggleEm)} />
    </div>
  );
}

/* ═══════════════ A list to choose from, by keyboard while the caret stays in the text ═══════════════ */

interface Choice {
  key: string;
  label: string;
  hint?: string;
  icon?: IconComponent;
  lead?: ReactNode;
  run: () => void;
}

function useChoices(editor: EditorHandle, choices: readonly Choice[], close: () => void) {
  const [at, setAt] = useState(0);
  const active = Math.min(at, Math.max(0, choices.length - 1));
  useEffect(() => {
    const { controller } = editor;
    const taken = (event: KeyboardEvent) => {
      if (event.isComposing) return false;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (choices.length) setAt((active + (event.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length);
      } else if (event.key === "Enter" || event.key === "Tab") {
        if (!choices[active]) return false;
        choices[active].run();
      } else if (event.key === "Escape") close();
      else return false;
      event.preventDefault();
      return true;
    };
    controller.onKey = taken;
    return () => {
      if (controller.onKey === taken) controller.onKey = null;
    };
  });
  return { active, setAt };
}

function Choices({ label, empty, choices, active, setAt }: { label: string; empty: string; choices: readonly Choice[]; active: number; setAt: (i: number) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    // Only the list scrolls to it, never the page: the panel may not stand at its place yet.
    const panel = list.current?.closest<HTMLElement>(".ed-menu");
    const item = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!panel || !item) return;
    const [outer, own] = [panel.getBoundingClientRect(), item.getBoundingClientRect()];
    if (own.top < outer.top + 6) panel.scrollTop -= outer.top + 6 - own.top;
    else if (own.bottom > outer.bottom - 6) panel.scrollTop += own.bottom - outer.bottom + 6;
  }, [active]);
  if (!choices.length) return <p className="ed-choices__empty">{empty}</p>;
  return (
    <div ref={list} className="ed-choices" role="listbox" aria-label={label}>
      {choices.map((choice, i) => {
        const Icon = choice.icon;
        return (
          <button key={choice.key} id={`${id}-${i}`} type="button" role="option" aria-selected={i === active} tabIndex={-1} className="ed-choice" onPointerMove={() => i !== active && setAt(i)} onMouseDown={(e) => e.preventDefault()} onClick={choice.run}>
            {Icon ? <Icon className="i" aria-hidden /> : (choice.lead ?? null)}
            <span className="ed-choice__label">{choice.label}</span>
            {choice.hint ? <span className="ed-key">{choice.hint}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

const fits = (label: string, query: string) => unaccented(label).toLowerCase().includes(unaccented(query).toLowerCase());

/** "/" on an empty line: what can come here. */
export function SlashMenu({ editor, root }: { editor: EditorHandle; root: Root }) {
  const slash = useEditorUi(editor.controller, (ui) => ui.slash);
  const [refused, setRefused] = useState<number | null>(null);
  useEffect(() => {
    if (!slash) setRefused(null);
  }, [slash]);
  return slash && refused !== slash.from ? <OpenSlash editor={editor} root={root} from={slash.from} query={slash.query} close={() => setRefused(slash.from)} /> : null;
}

function OpenSlash({ editor, root, from, query, close }: { editor: EditorHandle; root: Root; from: number; query: string; close: () => void }) {
  const { controller, assistant, t } = editor;
  const { ref, style } = usePlace(editor, root, { from, to: from }, "below");
  /** Takes the typed "/…" away, then does what was chosen. */
  const then = (run: () => void) => () => {
    controller.run((state, dispatch) => (dispatch?.(state.tr.delete(from, state.selection.from)), true));
    run();
  };
  const block = (kind: NewBlock) => then(() => controller.run(insertBlock(kind)));
  const all: Choice[] = [
    ...(assistant ? [{ key: "assist", label: t.slash.continue, icon: QuillIcon, hint: fmtKeys("Mod+J"), run: then(() => assistant.open()) }] : []),
    ...(["h1", "h2", "h3"] as const).map((kind) => ({ key: kind, label: t.style[kind], icon: HeadingIcon, run: block(kind) })),
    { key: "bullet", label: t.put.bullet, icon: ListIcon, run: block("bullet") },
    { key: "ordered", label: t.put.ordered, icon: ListOrderedIcon, run: block("ordered") },
    ...insertionsOf(editor).map(({ key, icon }) => ({ key, label: t.put[key], icon, run: then(() => insertInto(editor, key as Insertion)) })),
  ];
  const choices = all.filter((choice) => !query || fits(choice.label, query));
  const { active, setAt } = useChoices(editor, choices, close);
  return (
    <div ref={ref} className="ed-float ed-menu" style={style}>
      <Choices label={t.slash.label} empty={t.slash.empty} choices={choices} active={active} setAt={setAt} />
    </div>
  );
}

/* ═══════════════ A citation or a figure to point to ═══════════════ */

export function InsertPicker({ editor, root }: { editor: EditorHandle; root: Root }) {
  return editor.picking ? <OpenPicker key={editor.picking} editor={editor} root={root} kind={editor.picking} /> : null;
}

function OpenPicker({ editor, root, kind }: { editor: EditorHandle; root: Root; kind: "citation" | "crossref" }) {
  const { controller, config, setPicking, t } = editor;
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const [caret] = useState(() => controller.now.selection.from);
  const { ref, style } = usePlace(editor, root, { from: caret, to: caret }, "below");
  useEffect(() => input.current?.focus({ preventScroll: true }), []);
  const close = () => {
    setPicking(null);
    controller.view?.focus();
  };
  const then = (run: () => void) => () => {
    setPicking(null);
    run();
  };
  const all: Choice[] =
    kind === "citation"
      ? (config.references ?? []).map((r) => ({ key: r.key, label: r.text.trim() || r.key, lead: <span className="ed-choice__n num">[{r.n}]</span>, run: then(() => controller.run(insertCitation(r.key))) }))
      : controller.numbers.captions.map((c) => ({ key: String(c.pos), label: c.text || t.put.untitled, lead: <span className="ed-choice__n">{c.label}</span>, run: then(() => controller.run(insertCrossReference(c.pos))) }));
  const choices = all.filter((choice) => !query || fits(choice.label, query));
  const active = Math.min(at, Math.max(0, choices.length - 1));
  return (
    <div
      ref={ref}
      className="ed-float ed-menu ed-menu--wide"
      style={style}
      role="dialog"
      aria-label={kind === "citation" ? t.put.citation : t.put.crossref}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setPicking(null)}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
        else if (e.key === "ArrowDown") setAt((active + 1) % Math.max(1, choices.length));
        else if (e.key === "ArrowUp") setAt((active + choices.length - 1) % Math.max(1, choices.length));
        else if (e.key === "Enter" && !e.nativeEvent.isComposing) choices[active]?.run();
        else return;
        e.preventDefault();
      }}
    >
      {all.length > 6 ? <input ref={input} className="input ed-menu__search" value={query} placeholder={t.put.citationSearch} aria-label={t.put.citationSearch} onChange={(e) => setQuery(e.target.value)} /> : <button ref={input as never} type="button" className="sr-only" aria-hidden />}
      <Choices label={kind === "citation" ? t.put.citation : t.put.crossref} empty={kind === "citation" ? t.put.noReferences : t.put.noCaptions} choices={choices} active={active} setAt={setAt} />
    </div>
  );
}

/* ═══════════════ A citation, a formula, a gap selected by itself ═══════════════ */

export function AtomCard({ editor, root }: { editor: EditorHandle; root: Root }) {
  const atom = useEditorUi(editor.controller, (ui) => (ui.suggestion ? null : ui.atom));
  return atom ? <OpenAtom key={atom.pos} editor={editor} root={root} pos={atom.pos} /> : null;
}

function OpenAtom({ editor, root, pos }: { editor: EditorHandle; root: Root; pos: number }) {
  const { controller, config, assistant, t } = editor;
  const node = useEditorUi(controller, (ui) => ui.atom?.node ?? null);
  const editable = useEditorUi(controller, (ui) => ui.editable);
  const { ref, style } = usePlace(editor, root, { from: pos, to: pos + 1 }, "below");
  const reference = useMemo(() => (node?.type.name === "cite" ? config.references?.find((r) => r.key === node.attrs.key) : undefined), [node, config.references]);
  if (!node) return null;
  const card = (children: ReactNode) => (
    <div ref={ref} className="ed-float ed-card" style={style}>
      {children}
    </div>
  );
  switch (node.type.name) {
    case "cite":
      return card(
        <>
          <p className="ed-card__text" translate="no">
            {reference ? reference.text || reference.key : t.atom.unknownCitation}
          </p>
          <div className="ed-card__acts">
            {reference && config.onOpenReference ? (
              <Button size="sm" variant="secondary" onPress={() => config.onOpenReference!(reference.key)}>
                <QuoteIcon className="i" aria-hidden />
                {t.atom.openReference}
              </Button>
            ) : null}
            {reference?.source ? (
              <a className="link ed-card__link" href={reference.source} target="_blank" rel="noreferrer">
                {t.atom.openSource}
              </a>
            ) : null}
          </div>
        </>,
      );
    case "xref": {
      const target = controller.numbers.captions.find((c) => c.name === node.attrs.name);
      return card(
        <>
          <p className="ed-card__text" translate="no">
            {target ? `${target.label}. ${target.text}` : t.atom.unknownCrossref}
          </p>
          {target ? (
            <div className="ed-card__acts">
              <Button size="sm" variant="secondary" onPress={() => controller.show(target.pos)}>
                <Link2Icon className="i" aria-hidden />
                {t.atom.goTo}
              </Button>
            </div>
          ) : null}
        </>,
      );
    }
    case "gap": {
      if (!editable) return null;
      const what = /:\s*([^\]]*)\]$/.exec(node.attrs.text as string)?.[1]?.trim() ?? "";
      return card(
        <div className="ed-card__acts">
          <span className="ed-card__hint">{t.atom.gap}</span>
          {assistant && what ? (
            <Button size="sm" variant="secondary" onPress={() => assistant.open({ target: { kind: "blocks", ...blockRange(editor, pos) }, instruction: t.assist.fillGap(what) })}>
              <QuillIcon className="i" aria-hidden />
              {t.atom.gapAsk}
            </Button>
          ) : null}
        </div>,
      );
    }
    case "math":
      return editable ? <FormulaCard key={pos} editor={editor} pos={pos} tex={node.attrs.tex as string} display={node.attrs.display as boolean} place={{ ref, style }} /> : null;
    default:
      return null;
  }
}

function blockRange(editor: EditorHandle, pos: number): { from: number; to: number } {
  const $pos = editor.controller.now.doc.resolve(pos);
  return { from: $pos.before(1), to: $pos.after(1) };
}

function FormulaCard({ editor, pos, tex, display, place }: { editor: EditorHandle; pos: number; tex: string; display: boolean; place: ReturnType<typeof usePlace> }) {
  const { controller, t } = editor;
  const [text, setText] = useState(tex);
  const field = useRef<HTMLTextAreaElement>(null);
  const typed = useRef(tex);
  typed.current = text;
  // A formula just put in, or opened: its LaTeX is typed at once.
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  const change = (attrs: { tex?: string; display?: boolean }) =>
    controller.run((state, dispatch) => {
      const node = state.doc.nodeAt(pos);
      if (node?.type.name !== "math") return false;
      const tr = state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
      dispatch?.(tr.setSelection(NodeSelection.create(tr.doc, pos)));
      return true;
    }, false);
  const remove = () => controller.run((state, dispatch) => (state.doc.nodeAt(pos)?.type.name === "math" ? (dispatch?.(state.tr.delete(pos, pos + 1)), true) : false));
  /** Leaves the formula: the caret goes on after it; one left empty is taken away. */
  const leave = () => {
    if (!typed.current.trim()) return void remove();
    controller.run((state, dispatch) => (dispatch?.(state.tr.setSelection(NodeSelection.near(state.doc.resolve(pos + 1), 1))), true));
  };
  return (
    <div ref={place.ref} className="ed-float ed-card ed-card--formula" style={place.style}>
      <label className="field">
        <span className="label">{t.atom.formula}</span>
        <textarea
          ref={field}
          className="textarea ed-card__tex"
          value={text}
          rows={2}
          spellCheck={false}
          translate="no"
          onChange={(e) => {
            setText(e.target.value);
            change({ tex: e.target.value });
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
              e.preventDefault();
              leave();
            }
          }}
        />
      </label>
      <div className="ed-card__acts">
        <label className="ed-card__check">
          <input type="checkbox" checked={display} onChange={(e) => change({ display: e.target.checked })} />
          {t.atom.display}
        </label>
        <span className="grow" />
        <IconButton icon={TrashIcon} tip={t.atom.remove} size="sm" onPress={remove} />
        <Button size="sm" variant="secondary" onPress={leave}>
          {t.atom.done}
        </Button>
      </div>
    </div>
  );
}
