"use client";

import { useSyncExternalStore } from "react";

import type { ChatText } from "@/i18n/messages/chat";
import type { ArtifactTemplate } from "@/modules/artifacts/api";
import { LAYOUT_LIMITS, REPORT_FONTS, type LayoutNote, type ReportLayout } from "@/modules/work/docx-layout";
import { defaultTitle, generationInstructions, type Recipe } from "@/modules/work/model";
import type { QuizFormat } from "@/modules/work/quiz";

import type { ConversationScope } from "./api";

/**
 * New chat's model and store (preview `composer('new')`, `chat-modes.js`): which job the address names, what each job
 * asks the server for, and the choices that survive navigation like the draft does. The documents are
 * `useComposerFiles("new")`, shared by every job. No React components here, so the shell can send New chat back to Ask
 * without loading the page, and the request building runs under `node --test`.
 */

/* ═══════════════ Jobs ═══════════════ */

/** Ask is the conversation; Practice makes a quiz and Report a report, from a topic or the documents chosen here. */
export const CHAT_MODES = ["ask", "practice", "report"] as const;
export type ChatMode = (typeof CHAT_MODES)[number];

/** The job an address names (`/chat?mode=`); anything else — a job since removed, a typo — is Ask. */
export function chatModeOf(value: string | null | undefined): ChatMode {
  return CHAT_MODES.find((m) => m === value) ?? "ask";
}

/** New chat on a job. Ask is the plain address, so the sidebar's link and a shared `/chat` open it. */
export function chatHref(mode: ChatMode): string {
  return mode === "ask" ? "/chat" : `/chat?mode=${mode}`;
}

/** Switches job: a history entry, so Back returns to the previous one (the router follows the address). */
export function goToMode(mode: ChatMode) {
  window.history.pushState(null, "", chatHref(mode));
}

/* ═══════════════ What both jobs need to start ═══════════════ */

/** A work's title is at most this long; a longer topic is cut. */
export const TITLE_MAX = 120;

/** The title a topic gives: its first line that says something, cut to `TITLE_MAX` characters. */
export function topicTitle(text: string): string {
  const line = text.split("\n").find((l) => l.trim())?.trim().replace(/\s+/g, " ") ?? "";
  const chars = [...line];
  return chars.length <= TITLE_MAX ? line : `${chars.slice(0, TITLE_MAX - 1).join("").trimEnd()}…`;
}

/** A chosen file as the start check and the request see it. */
export interface StartFile {
  name: string;
  /** Item name (`workspaces/w/items/i`) once the file is stored. */
  item?: string;
  /** Still uploading, or its text is still being read. */
  busy?: "upload" | "prep";
  /** Why it can't be read from. */
  bad?: string;
}

export type StartProblem = { kind: "empty" } | { kind: "upload" | "prep"; name: string } | { kind: "bad"; name: string; why: string };

/** What stops a job from starting, first thing first; null when it can. One sentence or one file is enough. */
export function startProblem(text: string, files: readonly StartFile[]): StartProblem | null {
  if (!text.trim() && !files.length) return { kind: "empty" };
  const upload = files.find((f) => f.busy === "upload");
  if (upload) return { kind: "upload", name: upload.name };
  const prep = files.find((f) => f.busy === "prep");
  if (prep) return { kind: "prep", name: prep.name };
  const bad = files.find((f) => f.bad);
  return bad ? { kind: "bad", name: bad.name, why: bad.bad! } : null;
}

const stored = (files: readonly StartFile[]) => files.flatMap((f) => (f.item ? [f.item] : []));

/* ═══════════════ Templates ═══════════════ */

/**
 * A template's text (title, description, an example) in the reader's language, else Vietnamese (the profiles' source),
 * else whatever it has.
 */
export function templateText(map: Readonly<Record<string, string>> | undefined, lang: string): string {
  return map?.[lang] ?? map?.vi ?? Object.values(map ?? {})[0] ?? "";
}

/** The template a key names, when the server offers one. */
export const templateOf = (templates: readonly ArtifactTemplate[], key: string | null | undefined): ArtifactTemplate | undefined => (key ? templates.find((t) => t.key === key) : undefined);

/** How many of a template's examples the composer offers under the text (contract §H). */
export const EXAMPLES_MAX = 3;

/**
 * The example sentences the composer offers while a template is chosen (contract §H): its first three with text in the
 * reader's language (else the profile's), verbatim. None without a chosen template: the chips exist only with one.
 */
export function templateExamples(template: ArtifactTemplate | undefined, lang: string): string[] {
  return (template?.examples ?? [])
    .map((x) => templateText(x, lang))
    .filter(Boolean)
    .slice(0, EXAMPLES_MAX);
}

/* ═══════════════ Practice ═══════════════ */

/** Practice's choices (preview `chat-modes.js`). */
export const QUESTION_COUNTS = [5, 10, 15] as const;
export const EXAM_MINUTES = [10, 15, 30] as const;
export const DIFFICULTIES = ["easy", "balanced", "hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

/** How the quiz is set up; it waits while the person switches job and back. */
export interface PracticeOptions {
  /** `auto`: no number asked — the assistant writes as many as the material supports (at most 15). */
  count: (typeof QUESTION_COUNTS)[number] | "auto";
  mix: Difficulty;
  format: QuizFormat;
  /** Mock exam only. */
  minutes: (typeof EXAM_MINUTES)[number];
}

/** A person in a hurry only types a topic or picks a document (preview `DEFAULTS.practice`). */
export const PRACTICE_DEFAULTS: PracticeOptions = { count: "auto", mix: "balanced", format: "practice", minutes: 15 };

/**
 * The quiz Practice asks for (authoring contract §1, §2). `text` is only ever what the person typed: it becomes the
 * `Focus:` line, and the title when no document is chosen — a quiz from documents is titled by them, and its `Focus:`
 * line is absent unless something was typed, so reopening its setup never puts a document's name in the box.
 */
export function practiceRequest(text: string, o: PracticeOptions, files: readonly StartFile[]): Recipe {
  const focus = text.trim() || undefined;
  const options = { count: o.count, mix: o.mix, focus };
  return {
    kind: "QUIZ",
    workflow: "QUIZ",
    title: files.length ? defaultTitle("QUIZ", { docNames: files.map((f) => f.name), options, format: o.format }) : topicTitle(text),
    sources: stored(files),
    instructions: generationInstructions("QUIZ", options),
    format: o.format,
    minutes: o.format === "exam" ? o.minutes : undefined,
    count: o.count === "auto" ? undefined : o.count,
  };
}

/**
 * A ready-made start under Practice's composer (contract §D): a quiz template the server offers (`exam`, `quick`,
 * `deep`, …) as the options it sets, or `weak` — the client's own start from the topics a person missed, with the
 * documents those questions cite. `focus` is only ever those topics, said on the card they press.
 */
export interface PracticeStart {
  /** `weak`, or the template's key. */
  id: string;
  options: Pick<PracticeOptions, "count" | "mix" | "format"> & { minutes?: PracticeOptions["minutes"] };
  /** Item names. */
  docs: string[];
  focus?: string;
  /** The server's template (absent for `weak`). */
  template?: ArtifactTemplate;
}

/** A topic a person missed questions on, with the documents those questions cite. */
export interface WeakTopic {
  topic: string;
  docs: readonly string[];
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A quiz template as Practice sets it up: `options.questions` is the count (one Practice offers, else Auto),
 * `options.difficulty` the mix, `options.minutes` the time; the `exam` key is the timed Mock exam, every other key a
 * practice checked as you answer.
 */
export function practiceStartOf(template: ArtifactTemplate): PracticeStart {
  const o = template.options ?? {};
  const format: QuizFormat = template.key === "exam" ? "exam" : "practice";
  return {
    id: template.key ?? "",
    options: {
      format,
      count: oneOf(QUESTION_COUNTS, o.questions ?? null, Number) ?? "auto",
      mix: oneOf(DIFFICULTIES, o.difficulty ?? null) ?? "balanced",
      ...(format === "exam" ? { minutes: oneOf(EXAM_MINUTES, o.minutes ?? null, Number) ?? PRACTICE_DEFAULTS.minutes } : {}),
    },
    docs: [],
    template,
  };
}

/** Whether Practice is set up as a start would set it (the tile shows as chosen). */
export function isPracticeStart(o: PracticeOptions, s: PracticeStart): boolean {
  return o.format === s.options.format && o.count === s.options.count && o.mix === s.options.mix && (o.format !== "exam" || o.minutes === s.options.minutes);
}

/** The quiz template Practice is set up as, if any: its examples are the ones offered under the text. */
export function practiceTemplateOf(templates: readonly ArtifactTemplate[], o: PracticeOptions): ArtifactTemplate | undefined {
  return templates.find((t) => !!t.key && isPracticeStart(o, practiceStartOf(t)));
}

/**
 * The starts on offer: `weak` first — topics missed in attempts kept on this device, weakest first (left out without
 * any) — then one per quiz template, in the server's order. A "topic" that is only a document's name (`docNames`) is
 * not said as one: the document itself is chosen.
 */
export function practiceStarts(templates: readonly ArtifactTemplate[], weak: readonly WeakTopic[] = [], docNames: readonly string[] = []): PracticeStart[] {
  const out: PracticeStart[] = [];
  const top = weak.slice(0, 2);
  if (top.length) {
    const topics = top.map((t) => t.topic.trim()).filter((t) => t && !docNames.some((n) => sameName(n, t) || sameName(n.replace(/\.[a-z0-9]{1,5}$/i, ""), t)));
    const docs = [...new Set(top.flatMap((t) => t.docs))].slice(0, 5);
    if (topics.length || docs.length) out.push({ id: "weak", options: { format: "practice", count: "auto", mix: "balanced" }, docs, ...(topics.length ? { focus: topics.join(", ") } : {}) });
  }
  for (const template of templates) if (template.key) out.push(practiceStartOf(template));
  return out;
}

/* ═══════════════ Report ═══════════════ */

/**
 * The report's type as the `Report:` line says it: `auto` (the assistant picks from the request) or a server profile's
 * key (a DRAFT template, `useArtifactTemplates`). The client holds no list of its own: a key is any the server could
 * name (its profile rule), so a request made elsewhere reads back whatever type it had.
 */
export const AUTO_TYPE = "auto";
export type ReportType = string;

const TYPE_KEY = /^[a-z][a-z0-9_-]{0,31}$/;
const reportTypeOf = (value: string | null | undefined): ReportType | undefined => {
  const key = value?.trim().toLowerCase();
  return key && TYPE_KEY.test(key) ? key : undefined;
};

/** The type's name: Auto's own, the template's title in the reader's language, else the key as written. */
export function reportTypeTitle(t: Pick<ChatText["report"], "autoType">, type: ReportType, template: ArtifactTemplate | undefined, lang: string): string {
  return type === AUTO_TYPE ? t.autoType : template ? templateText(template.title, lang) || type : type;
}

/** The layout read from a department sample (`docx-layout.ts`), kept with what could not be read and the file's name
 *  (absent when the layout came back from a report's request: only its values were kept). */
export interface ReportSample {
  name: string | null;
  layout: ReportLayout;
  notes: readonly LayoutNote[];
  headerText: string | null;
}

const LAYOUT_KEYS = ["font", "size", "line", "top", "bottom", "left", "right", "page_number", "header"] as const;
const PAGE_NUMBERS: readonly ReportLayout["page_number"][] = ["bottom-center", "bottom-right", "top-center", "top-right"];
const HEADERS: readonly ReportLayout["header"][] = ["chapter", "title", "none"];
const within = (n: unknown, [min, max]: readonly [number, number]): n is number => typeof n === "number" && n >= min && n <= max;

/** A layout as the report's header takes it (contract §3 `layout`), or null when any value is not one it offers. */
export function layoutOf(value: unknown): ReportLayout | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const ok =
    REPORT_FONTS.some((f) => f === v.font) &&
    within(v.size, LAYOUT_LIMITS.size) &&
    within(v.line, LAYOUT_LIMITS.line) &&
    (["top", "bottom", "left", "right"] as const).every((side) => within(v[side], LAYOUT_LIMITS.margin)) &&
    PAGE_NUMBERS.some((p) => p === v.page_number) &&
    HEADERS.some((h) => h === v.header);
  // Exactly the header's keys, in its order: the server refuses unknown ones.
  return ok ? (Object.fromEntries(LAYOUT_KEYS.map((k) => [k, v[k]])) as unknown as ReportLayout) : null;
}

const bareId = (name: string) => name.split("/").pop() ?? name;
const stripExt = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, "");

/** What Report was set up with, beside the documents and the text. */
export interface ReportSetup {
  type: ReportType;
  /** The chosen template's request lines (`Report: thesis`, …). Absent on Auto, or while the server's list isn't there:
   *  the `Report:` line alone then says the type. */
  instructions?: string;
  /** From a department sample; null is the standard layout (no `Layout:` line: the server's default). */
  layout: ReportLayout | null;
}

/** The lines that say the type, first in the request: the template's, else `Report: <type>`. */
export function reportTypeLines(setup: Pick<ReportSetup, "type" | "instructions">): string[] {
  const lines = (setup.instructions ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines : [`Report: ${setup.type}`];
}

/**
 * The report Report asks for (authoring contract §1): a DRAFT whose request starts with the lines the server reads —
 * the type's (`reportTypeLines`), `Layout:` the sample's layout on one line, `Continue:` the stored file that is the
 * author's own unfinished text — followed by the person's words as written. Titled by the topic, else by the draft
 * file, else by the first document.
 */
export function reportRequest(text: string, setup: ReportSetup, files: readonly (StartFile & { draft?: boolean })[]): Recipe {
  const draft = files.find((f) => f.draft);
  const lines = reportTypeLines(setup);
  if (setup.layout) lines.push(`Layout: ${JSON.stringify(Object.fromEntries(LAYOUT_KEYS.map((k) => [k, setup.layout![k]])))}`);
  if (draft?.item) lines.push(`Continue: ${bareId(draft.item)}`);
  if (text.trim()) lines.push(text.trim());
  return {
    kind: "DRAFT",
    workflow: "DRAFT",
    title: topicTitle(text) || topicTitle(stripExt((draft ?? files[0])?.name ?? "")),
    sources: stored(files),
    instructions: lines.join("\n"),
  };
}

/** A report request read back (the run's message, Change setup): its lines, and the person's own words. */
export interface ReportRequest extends ReportSetup {
  /** Bare item ID of the author's unfinished file. */
  draft?: string;
  text: string;
}

const REQUEST_LINE = /^(report|layout|continue):[ \t]*(.*)$/i;

/** Reads `reportRequest`'s instructions as the server does: `Key: value`, key in any case, first occurrence wins. */
export function reportRequestOf(instructions: string | undefined): ReportRequest | null {
  const seen = new Map<string, string>();
  const words: string[] = [];
  for (const line of (instructions ?? "").split("\n")) {
    const m = REQUEST_LINE.exec(line);
    const key = m?.[1].toLowerCase();
    if (m && key && !seen.has(key)) seen.set(key, m[2].trim());
    else words.push(line);
  }
  const type = reportTypeOf(seen.get("report"));
  if (!type) return null;
  let layout: ReportLayout | null = null;
  try {
    layout = seen.has("layout") ? layoutOf(JSON.parse(seen.get("layout")!)) : null;
  } catch {
    /* not JSON: the standard layout, as the server falls back */
  }
  return { type, layout, draft: seen.get("continue") || undefined, text: words.join("\n").trim() };
}

/* ═══════════════ Store ═══════════════ */

/** Report's setup as New chat keeps it: the request's choices, what the sample said, and which chosen file is the draft. */
export interface ReportStart extends ReportSetup {
  sample: ReportSample | null;
  /** The chosen file that is the author's unfinished text: by its key while it uploads, by its item once named in an address. */
  draftKey: string | null;
  draftItem: string | null;
}

export const REPORT_DEFAULTS: ReportStart = { type: "auto", layout: null, sample: null, draftKey: null, draftItem: null };

interface NewChatStart {
  scope: ConversationScope;
  project: string | null;
  practice: PracticeOptions;
  report: ReportStart;
  /** Documents the address asked for that the caller can no longer open (said under the box, never named). */
  leftOut: number;
}

let newChatStart: NewChatStart = { scope: {}, project: null, practice: PRACTICE_DEFAULTS, report: REPORT_DEFAULTS, leftOut: 0 };
const listeners = new Set<() => void>();

/** Sets the new-chat composer's scope, project, or a job's options (URL entry on `/chat`, the tiles and the chips in the bar). */
export function setNewChatStart(next: Partial<NewChatStart>) {
  newChatStart = { ...newChatStart, ...next };
  for (const l of listeners) l();
}

/** Changes Report's setup, keeping the rest as it is now (a sample read a moment later must not undo a choice made meanwhile). */
export function setReportStart(next: Partial<ReportStart>) {
  setNewChatStart({ report: { ...newChatStart.report, ...next } });
}

/**
 * New chat as the sidebar, ⌘K and ⌘⇧O open it: Ask, keeping the documents and the typed text. Already on New chat in
 * another job, the address goes back to the plain one (replaced: opening New chat is not a step Back should undo).
 */
export function openAsk() {
  if (newChatStart.leftOut) setNewChatStart({ leftOut: 0 });
  if (typeof window === "undefined" || window.location.pathname !== "/chat") return;
  if (new URLSearchParams(window.location.search).has("mode")) window.history.replaceState(null, "", "/chat");
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNewChatStart(): NewChatStart {
  return useSyncExternalStore(subscribe, () => newChatStart, () => newChatStart);
}

const oneOf = <T extends string | number>(list: readonly T[], value: string | null, parse: (v: string) => unknown = String): T | undefined => {
  const v = value === null ? undefined : parse(value);
  return list.find((x) => x === v);
};

/**
 * Practice options from `/chat?mode=practice&count=&mix=&format=&minutes=` (`practiceHref`); values Practice doesn't
 * offer keep the current ones. `template=<key>` (`templateHref`) starts from that quiz template's setup when it is
 * among `templates`, so the Work page's tile opens Practice with its card chosen; the explicit values still win.
 */
export function practiceFromParams(params: URLSearchParams, templates: readonly ArtifactTemplate[] = []): PracticeOptions {
  const template = templateOf(templates, params.get("template"));
  const base: PracticeOptions = template?.kind === "QUIZ" ? { ...newChatStart.practice, ...practiceStartOf(template).options } : newChatStart.practice;
  return {
    count: params.get("count") === "auto" ? "auto" : (oneOf(QUESTION_COUNTS, params.get("count"), Number) ?? base.count),
    mix: oneOf(DIFFICULTIES, params.get("mix")) ?? base.mix,
    format: oneOf<QuizFormat>(["practice", "exam"], params.get("format")) ?? base.format,
    minutes: oneOf(EXAM_MINUTES, params.get("minutes"), Number) ?? base.minutes,
  };
}

/**
 * Report's setup from `/chat?mode=report&type=&layout=&draft=` (`reportHref`): a type or layout the address doesn't name
 * (or names wrongly) keeps the current one; `draft` is the bare ID of the document that is the author's unfinished text.
 * `template=<key>` (`templateHref`) is the type by another name: the Work page's tile opens Report with its card chosen.
 */
export function reportFromParams(params: URLSearchParams): ReportStart {
  const base = newChatStart.report;
  let layout: ReportLayout | null = null;
  try {
    layout = params.get("layout") ? layoutOf(JSON.parse(params.get("layout")!)) : null;
  } catch {
    /* a broken address keeps the current layout */
  }
  return {
    ...base,
    type: reportTypeOf(params.get("type")) ?? reportTypeOf(params.get("template")) ?? base.type,
    ...(layout ? { layout, sample: { name: null, layout, notes: [], headerText: null } } : {}),
    draftItem: params.get("draft") || base.draftItem,
  };
}
