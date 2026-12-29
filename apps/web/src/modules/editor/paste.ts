/**
 * What another program puts on the clipboard, made into the shapes the document has: Word writes its lists as
 * paragraphs with a typed bullet, and a table elsewhere has neither a caption nor single-paragraph cells.
 */

const BULLET = /^[\s\u00a0]*(?:[·•▪◦o§\-–]|\uf0b7|\uf0a7)[\s\u00a0]*$/;

const unwrap = (el: Element) => el.replaceWith(...el.childNodes);

/** Word's list paragraphs (`mso-list: l0 level2 lfo1`) in a row become one list, nested by their level. */
function wordLists(root: HTMLElement): void {
  const levelOf = (el: Element | null) => (el?.tagName === "P" ? Number(/mso-list:[^;]*\blevel(\d+)/i.exec(el.getAttribute("style") ?? "")?.[1] ?? 0) : 0);
  for (const first of root.querySelectorAll("p[style*='mso-list']")) {
    if (!first.isConnected || !levelOf(first)) continue;
    const lists: { level: number; el: HTMLElement }[] = [];
    let at: Element | null = first;
    while (at && levelOf(at)) {
      const level = levelOf(at);
      const mark = at.querySelector("[style*='mso-list:Ignore' i], [style*='mso-list: Ignore' i]");
      const ordered = !!mark && !BULLET.test(mark.textContent ?? "");
      mark?.remove();
      while (lists.length && lists.at(-1)!.level > level) lists.pop();
      if (lists.at(-1)?.level !== level) {
        const el = root.ownerDocument.createElement(ordered ? "ol" : "ul");
        const inside = lists.at(-1)?.el.lastElementChild;
        if (inside) inside.append(el);
        else at.before(el);
        lists.push({ level, el });
      }
      const next: Element | null = at.nextElementSibling;
      const item = root.ownerDocument.createElement("li");
      at.removeAttribute("style");
      item.append(at);
      lists.at(-1)!.el.append(item);
      at = next === lists[0]!.el ? next.nextElementSibling : next;
    }
  }
}

/** A cell holds one paragraph: more of them become its lines. */
function cells(table: Element): void {
  for (const cell of table.querySelectorAll("td, th")) {
    const lines = [...cell.querySelectorAll("p, div, li, h1, h2, h3, h4, h5, h6")].filter((el) => !el.querySelector("p, div, li"));
    if (!lines.length) continue;
    const line = cell.ownerDocument.createElement("p");
    lines.forEach((el, i) => line.append(...(i ? [cell.ownerDocument.createElement("br")] : []), ...el.childNodes));
    cell.replaceChildren(line);
  }
}

export function pastedHtml(html: string): string {
  // The editor's own: it already has every shape.
  if (html.includes("data-pm-slice")) return html;
  const root = new DOMParser().parseFromString(html, "text/html").body;
  for (const el of root.querySelectorAll("style, script, meta, link, title")) el.remove();
  for (const el of [...root.querySelectorAll("*")]) if (el.tagName.includes(":") || (el.tagName === "B" && /font-weight:\s*normal/i.test(el.getAttribute("style") ?? ""))) unwrap(el);
  wordLists(root);
  for (const table of root.querySelectorAll("table")) {
    if (table.parentElement?.closest("table")) continue;
    cells(table);
    const block = root.ownerDocument.createElement("div");
    const caption = root.ownerDocument.createElement("figcaption");
    block.className = "ed-table";
    caption.append(...(table.querySelector("caption")?.childNodes ?? []));
    table.querySelector("caption")?.remove();
    table.replaceWith(block);
    block.append(caption, table);
  }
  // Word ends its lines with a space that holds.
  return root.innerHTML.replace(/(?:&nbsp;|\u00a0)/g, " ");
}
