import { baseKeymap } from "prosemirror-commands";
import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor } from "prosemirror-gapcursor";
import { history } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { DOMSerializer, Fragment, Slice, type Node as PMNode } from "prosemirror-model";
import { EditorState, NodeSelection, Plugin, Selection, TextSelection, type Command } from "prosemirror-state";
import { tableEditing } from "prosemirror-tables";
import { Decoration, DecorationSet, EditorView, type NodeView } from "prosemirror-view";

import katex from "katex";

import { caretIn, editorKeys, lastLine, typingRules, type Caret } from "./commands.ts";
import { adoptOrigins, bodyOf, parseBlocksOf, parseBody, type WriteOptions } from "./markdown.ts";
import { isBlank, numbersIn, numbersKey, numbersPlugin, type NumberContext } from "./numbers.ts";
import { pastedHtml } from "./paste.ts";
import { schema } from "./schema.ts";
import { suggestionIn, suggestionPlugin, type Suggestion } from "./suggestion.ts";

/**
 * The editor of one document: the ProseMirror view and what React draws around it. It is given a body of text
 * (`grammar.ts`) and gives back the body a person made of it; saving, the document's header and what surrounds the text
 * belong to the page. React never renders inside the text: it reads `state` and calls commands.
 */

export interface EditorOptions extends WriteOptions {
  numbers: NumberContext;
  /** The body as the person left it, once typing rests. */
  onChange: (body: string) => void;
  /** A proposal was dropped because the text under it changed. */
  onDrop: () => void;
  /** Stores a picture pasted or dropped into the text and answers its address; null: pictures are not taken this way. */
  uploadPicture: ((file: File) => Promise<string>) | null;
  /** A picture could not be stored. */
  onPictureFailed: (error: unknown) => void;
  placeholder: { paragraph: string; section: string; heading: string; caption: string };
  /** The button of a section without text: the assistant writes it. Null: no assistant. */
  write: { label: string; run: (section: number) => void } | null;
}

/** What the page's parts read of the editor: replaced when something they show changed, the same object otherwise. */
export interface EditorUi {
  caret: Caret;
  editable: boolean;
  /** Selected words, for the bar over them. */
  selection: { from: number; to: number } | null;
  /** A citation, formula, gap… selected by itself. */
  atom: { pos: number; node: PMNode } | null;
  /** "/" typed on an empty line, with what follows it. */
  slash: { from: number; query: string } | null;
  suggestion: Suggestion | null;
  /** Counts what moves things on the page: floating parts place themselves again. */
  layout: number;
}

export interface FigureView {
  id: number;
  el: HTMLElement;
  node: PMNode;
  getPos: () => number | undefined;
  selected: boolean;
}

/** How long typing rests before the page is given the new body. */
const REST_MS = 200;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

export class DocumentEditor {
  view: EditorView | null = null;
  /** Elements the page draws into; they stand inside the text while a proposal is open. */
  readonly box = typeof document === "undefined" ? (null as unknown as HTMLElement) : Object.assign(document.createElement("div"), { className: "ed-box" });
  readonly live = typeof document === "undefined" ? (null as unknown as HTMLElement) : Object.assign(document.createElement("div"), { className: "ed-ins ed-ins--block ed-live" });
  private options: EditorOptions;
  private body: string;
  private ui: EditorUi;
  private readonly listeners = new Set<() => void>();
  private figures: readonly FigureView[] = [];
  private figureCount = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Keys taken by an open menu before the text sees them. */
  /** Places in the text that something is on its way to, kept right while the text changes. */
  private places = new Set<{ pos: number }>();
  onKey: ((event: KeyboardEvent) => boolean) | null = null;
  /** Labels of citations a proposal brings that the document does not list yet. */
  pending: readonly string[] = [];

  constructor(body: string, options: EditorOptions, editable: boolean) {
    this.options = options;
    this.body = body;
    this.editable = editable;
    if (this.box) this.box.contentEditable = "false";
    if (this.live) this.live.contentEditable = "false";
    this.state = this.create(body);
    this.ui = this.read(0);
  }

  private editable: boolean;
  /** The state while no view is mounted. */
  private state: EditorState;

  private create(body: string): EditorState {
    return EditorState.create({
      doc: parseBody(body),
      plugins: [
        typingRules(),
        keymap(editorKeys),
        keymap(baseKeymap),
        history({ newGroupDelay: 600 }),
        tableEditing(),
        dropCursor({ class: "ed-drop", width: 2, color: false }),
        gapCursor(),
        lastLine(),
        numbersPlugin(this.options.numbers),
        hints(() => ({ words: this.options.placeholder, write: this.editable ? this.options.write : null, editable: this.editable })),
        suggestionPlugin({ box: this.box, live: this.live, render: (nodes, block) => this.render(nodes, block), onDrop: () => this.options.onDrop() }),
      ],
    });
  }

  get now(): EditorState {
    return this.view?.state ?? this.state;
  }

  /* ── The page ── */

  mount(place: HTMLElement, attributes: Record<string, string>): void {
    this.view = new EditorView({ mount: place }, {
      state: this.state,
      attributes,
      editable: () => this.editable,
      // The caret stays clear of the row of tools above and, on a phone, of the bar below.
      scrollThreshold: { top: 64, right: 0, bottom: 72, left: 0 },
      scrollMargin: { top: 88, right: 0, bottom: 96, left: 0 },
      handleKeyDown: (_, event) => this.onKey?.(event) ?? false,
      nodeViews: { figure: (node, view, getPos) => this.figureView(node, getPos), math: (node) => mathView(node) },
      handleDOMEvents: {
        // An input method (Telex on macOS, a phone's keyboard) writes into the page itself: a gap that is selected makes
        // room first, as it does for a plain key.
        keydown: (_, event) => (event.keyCode === 229 && this.clearGap(), false),
        compositionstart: () => (this.clearGap(), false),
        beforeinput: (_, event) => (event.inputType.startsWith("insert") && this.clearGap(), false),
      },
      transformPastedHTML: pastedHtml,
      // A picture alone on the clipboard, or files dropped on the page. Word's own clipboard carries a picture of its
      // text beside the text: the text is what is meant.
      handlePaste: (view, event) => !event.clipboardData?.types.includes("text/html") && this.takePictures(event.clipboardData?.files, view.state.selection.from),
      handleDrop: (view, event) => this.takePictures(event.dataTransfer?.files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.from),
      clipboardTextParser: (text, _, plain) => {
        // Markdown pasted as text is read as what it says; anything else is its lines.
        const written = !plain && /^#{1,3} |^\|.+\|$|^[-*] |^\d+\. |\*\*|\[[@#]|\$[^\s$]/m.test(text);
        const nodes = written ? parseBlocksOf(text.replace(/\r\n?/g, "\n")) : text.split(/(?:\r\n?|\n)+/).map((line) => schema.nodes.paragraph.create(null, line ? schema.text(line) : null));
        return Slice.maxOpen(Fragment.fromArray(nodes.length ? nodes : [schema.nodes.paragraph.create()]));
      },
      clipboardSerializer: this.clipboard(),
      dispatchTransaction: (tr) => {
        const view = this.view!;
        for (const place of this.places) place.pos = tr.mapping.map(place.pos);
        view.updateState(view.state.apply(tr));
        if (tr.docChanged && !tr.getMeta("elsewhere")) this.changed();
        this.refresh(tr.docChanged || tr.getMeta("pointer") !== undefined);
      },
    });
    this.refresh(true);
  }

  unmount(): void {
    this.flush();
    if (!this.view) return;
    this.state = this.view.state;
    this.view.destroy();
    this.view = null;
    this.figures = [];
  }

  /** Pictures go in where they were put, once stored; the person writes on meanwhile. */
  private takePictures(files: FileList | undefined, pos: number): boolean {
    const upload = this.options.uploadPicture;
    const pictures = [...(files ?? [])].filter((file) => file.type.startsWith("image/"));
    if (!upload || !this.editable || !pictures.length) return false;
    const place = { pos };
    this.places.add(place);
    void (async () => {
      try {
        for (const picture of pictures) {
          const src = await upload(picture);
          if (!this.view) return;
          const { doc, tr } = this.now;
          const at = Math.min(place.pos, doc.content.size);
          const $at = doc.resolve(at);
          const figure = schema.nodes.figure.create({ src }, schema.nodes.caption.create());
          if (!$at.depth) tr.insert(at, figure);
          else if (isBlank($at.node(1))) tr.replaceWith($at.before(1), $at.after(1), figure);
          else tr.insert($at.after(1), figure);
          this.view.dispatch(tr);
        }
      } catch (error) {
        this.options.onPictureFailed(error);
      } finally {
        this.places.delete(place);
      }
    })();
    return true;
  }

  private clearGap(): void {
    const { selection, tr } = this.now;
    if (this.view && this.editable && selection instanceof NodeSelection && selection.node.type === schema.nodes.gap) this.view.dispatch(tr.deleteSelection());
  }

  /** A person's change: the page is told once typing rests. */
  private changed(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), REST_MS);
  }

  /** Gives the page what was typed now (before it saves, before it leaves). */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const body = bodyOf(this.now.doc, this.options);
    if (body === this.body) return;
    this.body = body;
    this.options.onChange(body);
  }

  /** The body changed elsewhere (the server, a panel): only what differs is replaced, so the caret stays. */
  setBody(body: string): void {
    if (this.timer) this.flush();
    if (body === this.body) return;
    this.body = body;
    const read = parseBody(body);
    const { state } = this.now === this.state ? { state: this.state } : { state: this.view!.state };
    const start = state.doc.content.findDiffStart(read.content);
    // Not a step of the person's own: undo goes back over what they typed, not over this.
    const tr = state.tr.setMeta("elsewhere", true).setMeta("addToHistory", false);
    if (start !== null) {
      let { a, b } = state.doc.content.findDiffEnd(read.content as never)!;
      const overlap = start - Math.min(a, b);
      if (overlap > 0) {
        a += overlap;
        b += overlap;
      }
      tr.replace(start, a, read.slice(start, b));
    }
    for (const key of ["lead", "trail"] as const) if (state.doc.attrs[key] !== read.attrs[key]) tr.setDocAttribute(key, read.attrs[key]);
    if (this.view) this.view.dispatch(tr);
    else this.state = state.apply(tr);
    adoptOrigins(this.now.doc, read);
  }

  setOptions(options: EditorOptions): void {
    const before = this.options;
    this.options = options;
    if (same(before.numbers, options.numbers) && before.write?.label === options.write?.label) return;
    const tr = this.now.tr.setMeta(numbersKey, options.numbers);
    if (this.view) this.view.dispatch(tr);
    else this.state = this.state.apply(tr);
  }

  setEditable(editable: boolean): void {
    if (editable === this.editable) return;
    this.editable = editable;
    this.view?.setProps({ editable: () => this.editable });
    this.refresh(true);
  }

  /* ── What React reads ── */

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getUi = (): EditorUi => this.ui;
  getFigures = (): readonly FigureView[] => this.figures;

  private read(layout: number): EditorUi {
    const state = this.now;
    const { selection } = state;
    const node = selection instanceof NodeSelection ? selection.node : null;
    const line = selection instanceof TextSelection && selection.empty && selection.$from.depth === 1 && selection.$from.parent.type === schema.nodes.paragraph ? selection.$from.parent.textContent : "";
    const slash = this.editable && /^\/[^\s/]*$/.test(line) && selection.$from.parentOffset === line.length ? { from: selection.$from.start(), query: line.slice(1) } : null;
    return {
      caret: caretIn(state),
      editable: this.editable,
      selection: selection instanceof TextSelection && !selection.empty && state.doc.textBetween(selection.from, selection.to, " ", " ").trim() ? { from: selection.from, to: selection.to } : null,
      atom: node?.isInline ? { pos: selection.from, node } : null,
      slash,
      suggestion: suggestionIn(state),
      layout,
    };
  }

  private refresh(moved: boolean): void {
    const next = this.read(moved ? this.ui.layout + 1 : this.ui.layout);
    const before = this.ui;
    this.ui = {
      ...next,
      caret: same(before.caret, next.caret) ? before.caret : next.caret,
      selection: same(before.selection, next.selection) ? before.selection : next.selection,
      slash: same(before.slash, next.slash) ? before.slash : next.slash,
      atom: before.atom?.node === next.atom?.node && before.atom?.pos === next.atom?.pos ? before.atom : next.atom,
    };
    for (const listener of [...this.listeners]) listener();
  }

  /* ── Acting ── */

  run(command: Command, focus = true): boolean {
    if (!this.view) return false;
    const done = command(this.view.state, this.view.dispatch, this.view);
    if (focus) this.view.focus();
    return done;
  }

  /** The numbers as they stand (for menus that list figures, sections, references). */
  get numbers() {
    return numbersIn(this.now);
  }

  /** Brings a place of the document to the reader: a section (1-based), one of its blocks (1-based), a gap in it. */
  reveal(place: { section: number | null; block?: number | null; gap?: string }, smooth = true): boolean {
    const view = this.view;
    if (!view) return false;
    const { doc } = view.state;
    let pos = 0;
    if (place.section !== null) {
      const entry = this.numbers.outline[place.section - 1];
      if (!entry) return false;
      pos = entry.pos;
    }
    const first = place.section !== null ? pos + doc.nodeAt(pos)!.nodeSize : 0;
    if (place.block) {
      let left = place.block;
      let at = first;
      while (at < doc.content.size && left) {
        const node = doc.nodeAt(at)!;
        if (node.type === schema.nodes.heading) break;
        if (!isBlank(node) && !--left) pos = at;
        at += node.nodeSize;
      }
    }
    const node = doc.nodeAt(pos);
    if (!node) return false;
    let gap = -1;
    if (place.gap !== undefined) node.descendants((child, offset) => void (gap < 0 && child.type === schema.nodes.gap && (!place.gap || child.attrs.text === place.gap) && (gap = pos + 1 + offset)));
    if (gap >= 0) view.dispatch(view.state.tr.setSelection(NodeSelection.create(doc, gap)));
    else if (this.editable) view.dispatch(view.state.tr.setSelection(Selection.near(doc.resolve(pos + 1), 1)));
    this.show(pos, smooth);
    if (this.editable) view.focus();
    return true;
  }

  /** Scrolls a block into view and lets the eye find it. */
  show(pos: number, smooth = true): void {
    const el = this.view?.nodeDOM(pos);
    if (!(el instanceof HTMLElement)) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: smooth && !still ? "smooth" : "auto", block: "center" });
    if (!still) el.animate([{ backgroundColor: "var(--accent-soft)" }, { backgroundColor: "transparent" }], { duration: 1400, easing: "ease-out" });
  }

  /* ── Drawing ── */

  /** Proposed nodes as they will read, with the numbers they have here. */
  render(nodes: readonly PMNode[], block: boolean): HTMLElement {
    const el = document.createElement(block ? "div" : "span");
    el.className = block ? "ed-ins ed-ins--block" : "ed-ins";
    el.contentEditable = "false";
    this.draw(el, nodes);
    return el;
  }

  draw(el: HTMLElement, nodes: readonly PMNode[]): void {
    el.replaceChildren(DOMSerializer.fromSchema(schema).serializeFragment(Fragment.fromArray(nodes as PMNode[])));
    const { citations, captions } = this.numbers;
    for (const cite of el.querySelectorAll<HTMLElement>(".ed-cite")) {
      const key = cite.dataset.key ?? "";
      const fresh = this.pending.indexOf(key);
      cite.dataset.label = `[${citations.get(key) ?? (fresh >= 0 ? citations.size + fresh + 1 : "?")}]`;
    }
    for (const xref of el.querySelectorAll<HTMLElement>(".ed-xref")) xref.dataset.label = captions.find((c) => c.name === xref.dataset.name)?.label ?? `[#${xref.dataset.name}]`;
    for (const math of el.querySelectorAll<HTMLElement>(".ed-math")) typeset(math, math.dataset.tex ?? "", math.dataset.display === "true");
  }

  /** Copied text carries the numbers as they read; pasted here again, they are citations. */
  private clipboard(): DOMSerializer {
    const base = DOMSerializer.fromSchema(schema);
    return new DOMSerializer(
      {
        ...base.nodes,
        cite: (node) => ["span", { class: "ed-cite", "data-key": node.attrs.key as string }, `[${this.numbers.citations.get(node.attrs.key as string) ?? "?"}]`],
        xref: (node) => ["span", { class: "ed-xref", "data-name": node.attrs.name as string }, this.numbers.captions.find((c) => c.name === node.attrs.name)?.label ?? ""],
      },
      base.marks,
    );
  }

  private figureView(node: PMNode, getPos: () => number | undefined): NodeView {
    const dom = document.createElement("figure");
    dom.className = "ed-figure";
    const el = document.createElement("div");
    el.className = "ed-figure__picture";
    el.contentEditable = "false";
    const contentDOM = document.createElement("div");
    dom.append(el, contentDOM);
    const id = ++this.figureCount;
    const put = (patch: Partial<FigureView>) => {
      this.figures = this.figures.map((f) => (f.id === id ? { ...f, ...patch } : f));
      this.notify();
    };
    this.figures = [...this.figures, { id, el, node, getPos, selected: false }];
    this.notify();
    return {
      dom,
      contentDOM,
      update: (next) => {
        if (next.type !== schema.nodes.figure) return false;
        if (next.attrs.src !== node.attrs.src || next.firstChild!.textContent !== node.firstChild!.textContent) put({ node: next });
        node = next;
        return true;
      },
      selectNode: () => {
        dom.classList.add("ProseMirror-selectednode");
        put({ selected: true });
      },
      deselectNode: () => {
        dom.classList.remove("ProseMirror-selectednode");
        put({ selected: false });
      },
      stopEvent: (event) => el.contains(event.target as Node) && !/^(drag|mousedown|click)/.test(event.type),
      ignoreMutation: (mutation) => !contentDOM.contains(mutation.target),
      destroy: () => {
        this.figures = this.figures.filter((f) => f.id !== id);
        this.notify();
      },
    };
  }

  private told = false;
  /** Views are made while the text is being drawn: React hears of them after. */
  private notify(): void {
    if (this.told) return;
    this.told = true;
    queueMicrotask(() => {
      this.told = false;
      for (const listener of [...this.listeners]) listener();
    });
  }
}

/** A formula typeset in `el`; one KaTeX cannot read stays as it was typed. */
export function typeset(el: HTMLElement, tex: string, display: boolean): void {
  try {
    el.innerHTML = katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: "ignore" });
    el.classList.remove("is-broken");
  } catch {
    el.textContent = tex;
    el.classList.add("is-broken");
  }
}

function mathView(node: PMNode): NodeView {
  const dom = document.createElement("span");
  dom.className = node.attrs.display ? "ed-math ed-math--display" : "ed-math";
  typeset(dom, node.attrs.tex as string, node.attrs.display as boolean);
  return { dom, ignoreMutation: () => true };
}

/** "AI writes this section", under a heading that has nothing yet. */
function writeButton(label: string, index: number, run: (index: number) => void): HTMLElement {
  const wrap = document.createElement("div");
  wrap.contentEditable = "false";
  const button = Object.assign(document.createElement("button"), { type: "button", className: "ed-write", textContent: label });
  button.addEventListener("click", () => run(index));
  wrap.append(button);
  return wrap;
}

/** Quiet words where nothing is written yet: the line the caret is on, a section without text, a title, a caption. */
function hints(options: () => { words: EditorOptions["placeholder"]; write: EditorOptions["write"]; editable: boolean }): Plugin {
  return new Plugin({
    props: {
      decorations(state) {
        const { words, write, editable } = options();
        const out: Decoration[] = [];
        const say = (pos: number, node: PMNode, text: string, extra = "") => out.push(Decoration.node(pos, pos + node.nodeSize, { class: `is-blank ${extra}`, "data-hint": text }));
        const { $from, empty } = state.selection;
        const line = empty && $from.depth === 1 && isBlank($from.parent) ? $from.before() : -1;
        for (const entry of numbersIn(state).outline) {
          const heading = state.doc.nodeAt(entry.pos)!;
          if (!heading.content.size) say(entry.pos, heading, words.heading);
          const next = entry.pos + heading.nodeSize;
          const below = entry.empty ? state.doc.nodeAt(next) : null;
          if (!editable || !below || !isBlank(below)) continue;
          say(next, below, words.section);
          if (write && !suggestionIn(state)) out.push(Decoration.widget(next + below.nodeSize, () => writeButton(write.label, entry.index, (index) => options().write?.run(index)), { side: 1, key: `ed-write:${entry.index}:${write.label}`, stopEvent: () => true, ignoreSelection: true }));
        }
        if (line >= 0 && editable && !out.some((d) => d.from === line)) say(line, $from.parent, words.paragraph);
        state.doc.forEach((node, pos) => {
          const caption = node.type === schema.nodes.figure || node.type === schema.nodes.table_block ? node.firstChild! : null;
          if (caption && !caption.content.size && editable) say(pos + 1, caption, words.caption);
        });
        return DecorationSet.create(state.doc, out);
      },
    },
  });
}
