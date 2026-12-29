import { Schema, type DOMOutputSpec, type Node as PMNode, type NodeSpec } from "prosemirror-model";
import { tableNodes } from "prosemirror-tables";

/**
 * What a document of the editor is made of: the blocks and marks of the text format (`grammar.ts`), nothing more, so
 * whatever can be typed can be stored. Citations, cross-references, gaps and formulas are single characters of the text
 * (atoms): they are selected, copied and deleted whole, and a number is never typed over. Their labels are computed
 * (`numbers.ts`) and put on the element as `data-label`; the element itself holds only what is stored.
 */

const tables = tableNodes({
  cellContent: "paragraph",
  cellAttributes: {
    align: {
      default: null,
      getFromDOM: (dom) => (dom.style.textAlign || null) as string | null,
      setDOMAttr: (value, attrs) => {
        if (value) attrs.style = `text-align: ${String(value)}`;
      },
    },
  },
});

const atom = (spec: NodeSpec): NodeSpec => ({ inline: true, group: "inline", atom: true, ...spec });
const data = (dom: HTMLElement, key: string) => dom.dataset[key] ?? "";

export const schema = new Schema({
  nodes: {
    doc: { content: "block+", attrs: { lead: { default: "" }, trail: { default: "\n" } } },
    paragraph: { content: "inline*", group: "block", parseDOM: [{ tag: "p" }], toDOM: () => ["p", 0] },
    heading: {
      content: "(text | gap)*",
      marks: "",
      group: "block",
      defining: true,
      attrs: { level: { default: 1 }, numbered: { default: true } },
      parseDOM: [1, 2, 3, 4, 5, 6].map((n) => ({ tag: `h${n}`, getAttrs: (dom: HTMLElement) => ({ level: Math.min(n, 3), numbered: data(dom, "plain") !== "true" }) })),
      toDOM: (node): DOMOutputSpec => [`h${Number(node.attrs.level) + 1}`, { class: `ed-h ed-h--l${node.attrs.level}`, ...(node.attrs.numbered ? {} : { "data-plain": "true" }) }, 0],
    },
    bullet_list: { content: "list_item+", group: "block list", parseDOM: [{ tag: "ul" }], toDOM: () => ["ul", 0] },
    ordered_list: {
      content: "list_item+",
      group: "block list",
      attrs: { start: { default: 1 } },
      parseDOM: [{ tag: "ol", getAttrs: (dom) => ({ start: (dom as HTMLOListElement).start || 1 }) }],
      toDOM: (node) => (node.attrs.start === 1 ? ["ol", 0] : ["ol", { start: node.attrs.start as number }, 0]),
    },
    list_item: { content: "paragraph list*", defining: true, parseDOM: [{ tag: "li" }], toDOM: () => ["li", 0] },
    blockquote: { content: "paragraph+", group: "block", defining: true, parseDOM: [{ tag: "blockquote" }], toDOM: () => ["blockquote", { class: "ed-quote" }, 0] },
    code_block: {
      content: "text*",
      marks: "",
      group: "block",
      code: true,
      defining: true,
      attrs: { info: { default: "" } },
      parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
      toDOM: () => ["pre", { class: "ed-code", spellcheck: "false" }, ["code", 0]],
    },
    /** Markdown the editor has no shape for (a rule, HTML, a list with check boxes): kept and edited as it is written. */
    source_block: {
      content: "text*",
      marks: "",
      group: "block",
      code: true,
      defining: true,
      parseDOM: [{ tag: "pre[data-source]", preserveWhitespace: "full", priority: 60 }],
      toDOM: () => ["pre", { class: "ed-source", "data-source": "", spellcheck: "false" }, ["code", 0]],
    },
    caption: { content: "inline*", defining: true, parseDOM: [{ tag: "figcaption" }, { tag: "p.ed-caption", priority: 60 }], toDOM: () => ["figcaption", { class: "ed-caption" }, 0] },
    figure: {
      content: "caption",
      group: "block",
      isolating: true,
      attrs: { src: { default: "" }, name: { default: null } },
      parseDOM: [{ tag: "figure.ed-figure", getAttrs: (dom) => ({ src: data(dom, "src"), name: data(dom, "name") || null }) }],
      toDOM: (node) => ["figure", { class: "ed-figure", "data-src": node.attrs.src as string, "data-name": (node.attrs.name as string | null) ?? "" }, 0],
    },
    table_block: {
      content: "caption table",
      group: "block",
      isolating: true,
      attrs: { name: { default: null } },
      parseDOM: [{ tag: "div.ed-table", getAttrs: (dom) => ({ name: data(dom, "name") || null }) }],
      toDOM: (node) => ["div", { class: "ed-table", "data-name": (node.attrs.name as string | null) ?? "" }, 0],
    },
    ...tables,
    table: { ...tables.table, group: undefined, toDOM: () => ["div", { class: "ed-table__scroll" }, ["table", ["tbody", 0]]] },
    text: { group: "inline" },
    hard_break: { inline: true, group: "inline", selectable: false, parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
    /** `[@key]` */
    cite: atom({
      attrs: { key: {} },
      parseDOM: [{ tag: "span.ed-cite", getAttrs: (dom) => ({ key: data(dom, "key") }) }],
      toDOM: (node) => ["span", { class: "ed-cite", "data-key": node.attrs.key as string }],
      leafText: (node) => `[@${node.attrs.key}]`,
    }),
    /** `[#name]` */
    xref: atom({
      attrs: { name: {} },
      parseDOM: [{ tag: "span.ed-xref", getAttrs: (dom) => ({ name: data(dom, "name") }) }],
      toDOM: (node) => ["span", { class: "ed-xref", "data-name": node.attrs.name as string }],
      leafText: (node) => `[#${node.attrs.name}]`,
    }),
    /** A place the author still has to fill in, as it is written: `[CẦN BỔ SUNG: …]`. */
    gap: atom({
      attrs: { text: {} },
      parseDOM: [{ tag: "mark.ed-gap", getAttrs: (dom) => ({ text: dom.textContent ?? "" }) }],
      toDOM: (node) => ["mark", { class: "ed-gap" }, node.attrs.text as string],
      leafText: (node) => node.attrs.text as string,
    }),
    /** `$tex$`, or `$$tex$$` shown on its own line. */
    math: atom({
      attrs: { tex: {}, display: { default: false } },
      parseDOM: [{ tag: "span.ed-math", getAttrs: (dom) => ({ tex: data(dom, "tex"), display: data(dom, "display") === "true" }) }],
      toDOM: (node) => ["span", { class: "ed-math", "data-tex": node.attrs.tex as string, "data-display": String(node.attrs.display) }, node.attrs.tex as string],
      leafText: (node) => `$${node.attrs.tex}$`,
    }),
    /** Inline Markdown without a shape of its own (HTML, a picture inside a sentence). */
    source: atom({
      attrs: { text: {} },
      parseDOM: [{ tag: "code.ed-inline-source", priority: 60, getAttrs: (dom) => ({ text: dom.textContent ?? "" }) }],
      toDOM: (node) => ["code", { class: "ed-inline-source" }, node.attrs.text as string],
      leafText: (node) => node.attrs.text as string,
    }),
  },
  marks: {
    link: {
      attrs: { href: {}, title: { default: null } },
      inclusive: false,
      parseDOM: [{ tag: "a[href]", getAttrs: (dom) => ({ href: dom.getAttribute("href"), title: dom.getAttribute("title") }) }],
      toDOM: (mark) => ["a", { href: mark.attrs.href as string, title: mark.attrs.title as string | null, class: "link", rel: "noreferrer" }, 0],
    },
    strong: { parseDOM: [{ tag: "strong" }, { tag: "b", getAttrs: (dom) => dom.style.fontWeight !== "normal" && null }, { style: "font-weight", getAttrs: (v) => /^(bold(er)?|[6-9]\d{2})$/.test(v) && null }], toDOM: () => ["strong", 0] },
    em: { parseDOM: [{ tag: "em" }, { tag: "i" }, { style: "font-style=italic" }], toDOM: () => ["em", 0] },
    strike: { parseDOM: [{ tag: "s" }, { tag: "del" }], toDOM: () => ["s", 0] },
    code: { code: true, excludes: "strong em strike link", parseDOM: [{ tag: "code" }], toDOM: () => ["code", 0] },
  },
});

export type { PMNode };

/** The kinds of the document's own children that hold a line of text and can become one another. */
export const isTextblock = (node: PMNode) => node.type === schema.nodes.paragraph || node.type === schema.nodes.heading;
