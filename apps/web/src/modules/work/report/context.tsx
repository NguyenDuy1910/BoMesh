"use client";

import { createContext, useContext, type Context, type ReactNode } from "react";

import type { ReportMessages } from "@/i18n/messages/report";

import type { WorkActions } from "../actions";
import type { Artifact } from "../model";
import type { DisplayContext } from "./display";
import type { Block, Check, Labels, Numbering, Reference, ReportText, Section } from "./model";
import type { MarkdownHandlers } from "./parts";
import type { ReportDoc } from "./useReportDoc";

export type ReportTab = "check" | "cover" | "layout" | "references" | "versions";

/**
 * What the report page shows around its document: the panel's tab, write or print view, the download dialog, and on
 * narrow screens which drawer is open. It lives in the work page's one panel state, so the page header (Print view,
 * Download, ⋯ Version history) and the report body share it.
 */
export interface ReportUi {
  kind: "report";
  tab: ReportTab;
  view: "write" | "print";
  download: boolean;
  /** Narrow screens: contents and the panel are drawers. */
  drawer: "contents" | "panel" | null;
  /** What the panel should bring into view once (a cover field, a reference key). */
  focus?: string;
}

export const REPORT_UI: ReportUi = { kind: "report", tab: "check", view: "write", download: false, drawer: null };

/** The report's state out of the work page's panel state (anything else: the defaults). */
export function reportUi(panel: { kind: string } | ReportUi | null | undefined): ReportUi {
  return panel && "view" in panel ? panel : REPORT_UI;
}

/** A paragraph the assistant just changed: the block (where it starts) and the revision to go back to. */
export interface Suggestion {
  start: number;
  /** The revision before the assistant's change (Restore mine rolls back to it). */
  before: number;
  /** The revision the assistant wrote; the mark shows only while it is the current one. */
  after: string | null;
}

/** What the open table or figure editor works on. */
export interface Editing {
  kind: "table" | "figure";
  start: number;
}

/** A check with where it is on the page: the element to go to, and its section (null: the header, or text before the first heading). */
export interface PlacedCheck extends Check {
  place: string | null;
  where: Section | null;
}

/* ═══════════════ What the page hands to its parts ═══════════════
   A thesis is a hundred pages of blocks, and a person types in one of them. So the page is not one value every part
   listens to: it is split by how often each piece changes, and a part reads only the pieces it shows.
   - tools: never (what the page does);
   - layout: when the structure or the header changes (not while typing: the open editor is one slot);
   - numbers: when a number or a label changes;
   - review: after a pause in typing (what is read from the whole text);
   - marks, ui, saved: an editor opened, a panel chosen, a save;
   - draft: every key — read by the open text editor alone. */

/** What the page does. Every member keeps its identity, so reading the tools never draws a part again. */
export interface PageTools {
  t: ReportMessages;
  doc: ReportDoc;
  /** Puts the server's newer artifact on the page. */
  refresh: WorkActions["refresh"];
  /** What a block's marks do when pressed, and their words. */
  handlers: MarkdownHandlers;
  setUi: (patch: Partial<ReportUi>) => void;
  /** Brings an element of the document into view and focuses it. */
  jump: (id: string) => void;
  /** Starts a run of the assistant (ReviseArtifact with one request line); resolves true when it finished. */
  run: (instructions: string) => Promise<boolean>;
  /** Asks the assistant to change the paragraph at `start` (a layout offset). */
  assist: (start: number, action: "rewrite" | "shorten" | "expand" | "cite") => void;
  keepSuggestion: () => void;
  restoreMine: () => void;
  setEditing: (editing: Editing | null) => void;
  setRenaming: (start: number | null) => void;
  /** Applies a removal and offers Undo; an undo keeps whatever was changed elsewhere since. */
  removeWithUndo: (message: string, change: (report: ReportText, at: number) => ReportText, at?: number) => void;
}

/** The report as laid out: the open text editor's span is one slot paragraph, so typing changes none of this. */
export interface PageLayout {
  report: ReportText;
  blocks: readonly Block[];
  unsectioned: readonly Block[];
  sections: readonly Section[];
  /** The report's own words, in its language. */
  labels: Labels;
  /** The owner may change the report now (not while the assistant writes, not while it is in review). */
  canEdit: boolean;
  /** The assistant is writing (GENERATING). */
  busy: boolean;
  narrow: boolean;
  /** Where the open text editor's slot starts in `report.body`; null when none is open. */
  slot: number | null;
}

/** What a block's Markdown is shown with. Both keep their identity until a number or a label changes. */
export interface PageNumbers {
  displayCtx: DisplayContext;
  /** Caption label by block start. */
  captionLabels: ReadonlyMap<number, string>;
}

/** What is read from the whole text, typing included, once typing rests. */
export interface PageReview {
  /** Every section with what is being typed counted in (contents, progress); the layout's `sections` are the document's. */
  outline: readonly Section[];
  numbering: Numbering;
  /** The reference list as printed, and each reference's number by key. */
  references: readonly { reference: Reference; n: number; cited: boolean }[];
  citationNumbers: ReadonlyMap<string, number>;
  checks: readonly PlacedCheck[];
}

/** What is open in the document. */
export interface PageMarks {
  editing: Editing | null;
  /** The heading being renamed in place (where it starts). */
  renaming: number | null;
  /** The paragraph the assistant just changed and the person has not kept or restored yet (where it starts). */
  suggested: number | null;
}

/** The artifact and the revision the working copy agrees with: they move with every save. */
export interface PageSaved {
  artifact: Artifact;
  revision: string;
}

const Tools = createContext<PageTools | null>(null);
const Layout = createContext<PageLayout | null>(null);
const Numbers = createContext<PageNumbers | null>(null);
const Review = createContext<PageReview | null>(null);
const Marks = createContext<PageMarks | null>(null);
const Ui = createContext<ReportUi | null>(null);
const Saved = createContext<PageSaved | null>(null);
const Draft = createContext<string | null>(null);

export interface ReportPage {
  tools: PageTools;
  layout: PageLayout;
  numbers: PageNumbers;
  review: PageReview;
  marks: PageMarks;
  ui: ReportUi;
  saved: PageSaved;
  /** The open text editor's text. */
  draft: string;
}

export function ReportProvider({ page, children }: { page: ReportPage; children: ReactNode }) {
  return (
    <Tools.Provider value={page.tools}>
      <Layout.Provider value={page.layout}>
        <Numbers.Provider value={page.numbers}>
          <Review.Provider value={page.review}>
            <Marks.Provider value={page.marks}>
              <Ui.Provider value={page.ui}>
                <Saved.Provider value={page.saved}>
                  <Draft.Provider value={page.draft}>{children}</Draft.Provider>
                </Saved.Provider>
              </Ui.Provider>
            </Marks.Provider>
          </Review.Provider>
        </Numbers.Provider>
      </Layout.Provider>
    </Tools.Provider>
  );
}

function usePiece<T>(context: Context<T | null>): T {
  const value = useContext(context);
  if (value === null) throw new Error("used outside a report page");
  return value;
}

export const useTools = () => usePiece(Tools);
export const useLayout = () => usePiece(Layout);
export const useNumbers = () => usePiece(Numbers);
export const useReview = () => usePiece(Review);
export const useMarks = () => usePiece(Marks);
export const useUi = () => usePiece(Ui);
export const useSaved = () => usePiece(Saved);
/** The open text editor's text: changes with every key, so only the editor reads it. */
export const useDraft = () => usePiece(Draft);

/** Element ids of the document's places (contents, checks and cross-references jump to them). */
export const anchors = {
  cover: "rp-cover",
  front: (part: string) => `rp-front-${part}`,
  section: (index: number) => `rp-s-${index}`,
  block: (start: number) => `rp-b-${start}`,
  references: "rp-refs",
  reference: (key: string) => `rp-ref-${key}`,
} as const;
