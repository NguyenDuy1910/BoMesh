"use client";

import { createContext, useContext, type Context, type ReactNode } from "react";

import type { ReportMessages } from "@/i18n/messages/report";
import type { EditorHandle } from "@/modules/editor";
import type { Section } from "@/modules/editor/grammar";

import type { WorkActions } from "../actions";
import type { Artifact } from "../model";
import type { Check, Labels, Reference, ReportText } from "./model";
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

/** A check with its section (null: the header, or text before the first heading). */
export interface PlacedCheck extends Check {
  where: Section | null;
}

/** A place of the document's text: a section (1-based; null: before the first heading), one of its blocks, a gap in it. */
export interface TextPlace {
  section: number | null;
  block?: number | null;
  gap?: string;
}

/* ═══════════════ What the page hands to its parts ═══════════════
   A thesis is a hundred pages, and a person types in one line of it. The text itself is the editor's
   (`modules/editor`), outside React; around it a part reads only the piece it shows, by how often it changes.
   - tools: never (what the page does);
   - layout: when the header or who may edit changes;
   - review: after a pause in typing (what is read from the whole text);
   - ui, saved: a panel chosen, a save. */

/** What the page does. Every member keeps its identity, so reading the tools never draws a part again. */
export interface PageTools {
  t: ReportMessages;
  doc: ReportDoc;
  /** Puts the server's newer artifact on the page. */
  refresh: WorkActions["refresh"];
  setUi: (patch: Partial<ReportUi>) => void;
  /** Brings a part outside the text (cover, front parts, references) into view and focuses it. */
  jump: (id: string) => void;
  /** Brings a place of the text into view, the caret in it (a gap selected, ready to be typed over). */
  reveal: (place: TextPlace) => void;
  /** Adds a chapter at the end and puts the caret in its title. */
  addChapter: () => void;
  /** Starts a run of the assistant (ReviseArtifact with one request line); resolves true when it finished. */
  run: (instructions: string) => Promise<boolean>;
  /** Applies a removal and offers Undo; an undo keeps whatever was changed elsewhere since. */
  removeWithUndo: (message: string, change: (report: ReportText) => ReportText) => void;
}

export interface PageLayout {
  report: ReportText;
  /** The report's own words, in its language. */
  labels: Labels;
  /** The owner may change the report now (not while the assistant writes, not while it is in review). */
  canEdit: boolean;
  /** The assistant is writing (GENERATING). */
  busy: boolean;
  narrow: boolean;
}

/** What is read from the whole text once typing rests. */
export interface PageReview {
  outline: readonly Section[];
  /** The reference list as printed, and each reference's number by key. */
  references: readonly { reference: Reference; n: number; cited: boolean }[];
  citationNumbers: ReadonlyMap<string, number>;
  /** Figures and captioned tables in order, as the lists of the front parts print them. */
  captions: readonly { kind: "figure" | "table"; label: string; text: string; section: number | null; block: number }[];
  checks: readonly PlacedCheck[];
}

/** The artifact and the revision the working copy agrees with: they move with every save. */
export interface PageSaved {
  artifact: Artifact;
  revision: string;
}

const Tools = createContext<PageTools | null>(null);
const Layout = createContext<PageLayout | null>(null);
const Review = createContext<PageReview | null>(null);
const Ui = createContext<ReportUi | null>(null);
const Saved = createContext<PageSaved | null>(null);
const Editor = createContext<EditorHandle | null>(null);

export interface ReportPage {
  tools: PageTools;
  layout: PageLayout;
  review: PageReview;
  ui: ReportUi;
  saved: PageSaved;
  editor: EditorHandle;
}

export function ReportProvider({ page, children }: { page: ReportPage; children: ReactNode }) {
  return (
    <Tools.Provider value={page.tools}>
      <Layout.Provider value={page.layout}>
        <Review.Provider value={page.review}>
          <Ui.Provider value={page.ui}>
            <Saved.Provider value={page.saved}>
              <Editor.Provider value={page.editor}>{children}</Editor.Provider>
            </Saved.Provider>
          </Ui.Provider>
        </Review.Provider>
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
export const useReview = () => usePiece(Review);
export const useUi = () => usePiece(Ui);
export const useSaved = () => usePiece(Saved);
export const useEditorHandle = () => usePiece(Editor);

/** Element ids of the document's places outside the text, and of its headings. */
export const anchors = {
  cover: "rp-cover",
  front: (part: string) => `rp-front-${part}`,
  section: (index: number) => `rp-s-${index}`,
  references: "rp-refs",
  reference: (key: string) => `rp-ref-${key}`,
} as const;
