/**
 * The view-model of a rail of steps, shared by the Ask tab (a turn's searches and reads) and Work (an operation's
 * steps streamed by WatchOperation). Pure types: `StepRail` renders a list of `FlowStep`; `labels.ts` builds one from
 * server steps; `AnswerFlow` builds one from a turn's steps.
 */

import type { Schema } from "@/lib/api/client";

export type FlowKind = "search" | "read" | "outline" | "write" | "check" | "save" | "export";

/** A document a step read or found, as its thumbnail shows it. */
export interface FlowDoc {
  /** Item resource name (`workspaces/{w}/items/{item}`): its key and what opening it needs. */
  item: string;
  title: string;
  collection?: string;
  updateTime?: string;
  /** Where in the document the best match is (`locationLabel`), said before the quote. */
  location?: string;
  /** Source numbers once the answer cites it. */
  cited?: number[];
  /** The document's type and file name, for the icon that stands in for its first page. */
  mime?: string;
  fileName?: string;
  /** The matching passage. */
  quote?: string;
  /** What its first page looks like, for its thumbnail (absent until made). */
  cover?: Schema<"DocumentCover">;
  /** It is being read now. */
  reading?: boolean;
}

export interface FlowStep {
  /** Identity: an operation step's `name`, or a turn step's id. */
  name: string;
  kind: FlowKind;
  /** What the row says, already in the active language. */
  label: string;
  live: boolean;
  /** Documents read or found, as thumbnails under the row. */
  docs?: FlowDoc[];
  /** Progress inside the step (questions written over asked, cells done over all). */
  count?: { done: number; total: number };
  /** It failed: the row reads in the danger tone. */
  bad?: boolean;
  /** A verbatim detail beside the label: a search's query, as written. */
  detail?: string;
}
