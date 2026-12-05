/**
 * Math in answers, rendered with KaTeX once per formula.
 *
 * The rehype plugin turns remark-math's `math-inline` / `math-display` code (and ` ```math ` fences) into KaTeX
 * markup, like rehype-katex, but keeps each rendered formula by `(TeX, display)`: a formula re-parsed in the block
 * being written, or the same formula in another answer, is copied from the cache instead of typeset again.
 */

import { fromHtmlIsomorphic } from "hast-util-from-html-isomorphic";
import katex from "katex";

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/** Rendered formulas, oldest first; bounded so a long session never grows it without end. */
const rendered = new Map<string, HastNode[]>();
const MAX_FORMULAS = 500;

function textOf(node: HastNode): string {
  return node.type === "text" ? (node.value ?? "") : (node.children ?? []).map(textOf).join("");
}

function typeset(tex: string, displayMode: boolean): HastNode[] {
  const key = `${displayMode ? "D" : "I"}\u0000${tex}`;
  let nodes = rendered.get(key);
  if (!nodes) {
    let html: string | null = null;
    try {
      html = katex.renderToString(tex, { displayMode, throwOnError: false, strict: "ignore" });
    } catch (error) {
      nodes = [{ type: "element", tagName: "span", properties: { className: ["katex-error"], title: String(error) }, children: [{ type: "text", value: tex }] }];
    }
    nodes ??= fromHtmlIsomorphic(html!, { fragment: true }).children as HastNode[];
    rendered.set(key, nodes);
    if (rendered.size > MAX_FORMULAS) rendered.delete(rendered.keys().next().value!);
  }
  // The tree is changed by later plugins and React reads it: every use gets its own copy.
  return structuredClone(nodes);
}

function classes(node: HastNode): readonly unknown[] {
  const value = node.properties?.className;
  return Array.isArray(value) ? value : [];
}

function transform(parent: HastNode): void {
  const children = parent.children;
  if (!children) return;
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]!;
    if (child.type !== "element") continue;
    // A ` ```math ` fence: the whole `<pre>` is display math.
    const fenced = child.tagName === "pre" && child.children?.length === 1 && classes(child.children[0]!).includes("language-math");
    const own = classes(child);
    const display = fenced || own.includes("math-display");
    if (fenced || own.includes("math-inline") || own.includes("math-display") || own.includes("language-math")) {
      const nodes = typeset(textOf(child), display);
      children.splice(index, 1, ...nodes);
      index += nodes.length - 1;
      continue;
    }
    transform(child);
  }
}

export function rehypeKatexCached() {
  return (tree: HastNode) => transform(tree);
}
