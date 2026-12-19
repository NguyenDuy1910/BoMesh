"use client";

import { openDocumentPreview, type PreviewCitation } from "../preview/store";
import { samePassage, type Reference } from "./reference";

/**
 * The one way every surface opens a citation (preview `X.openCitation`): the shared preview on the Original of the
 * cited revision, the cited passage marked. The list is stepped document by document, in the order each document is
 * first cited; `at` (the passage a marker cites) or else `n` (a marker number) picks the citation to open on.
 */
export function openCitation(citations: PreviewCitation | readonly PreviewCitation[], { n, at, from }: { n?: number; at?: Reference; from?: string } = {}) {
  const list = (Array.isArray(citations) ? citations : [citations as PreviewCitation]).filter((c) => c.item && c.refs.length);
  if (!list.length) return;
  const order = [...new Set(list.map((c) => c.item))];
  const sorted = list.map((c, k) => ({ c, k })).sort((a, b) => order.indexOf(a.c.item) - order.indexOf(b.c.item) || a.k - b.k).map((x) => x.c);
  const start = at ? sorted.findIndex((c) => samePassage(c, at)) : -1;
  openDocumentPreview({ citations: sorted, n, start: start >= 0 ? start : undefined, from });
}
