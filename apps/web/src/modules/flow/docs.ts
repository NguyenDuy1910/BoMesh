import type { Schema } from "@/lib/api/client";

import type { FlowDoc } from "./types";

/** A document the page has loaded (a FULL item) as a step's card: title, where it lives, how fresh, its type and first page. */
export function itemDoc(item: Schema<"Item">): FlowDoc {
  const doc: FlowDoc = { item: item.name ?? "", title: item.displayName ?? "" };
  const collection = item.ancestors?.[0]?.displayName;
  if (collection) doc.collection = collection;
  if (item.updateTime) doc.updateTime = item.updateTime;
  if (item.document?.mimeType) doc.mime = item.document.mimeType;
  if (item.document?.fileName) doc.fileName = item.document.fileName;
  if (item.document?.cover) doc.cover = item.document.cover;
  return doc;
}
