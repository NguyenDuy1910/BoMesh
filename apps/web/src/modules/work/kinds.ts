import { BookOpen, CircleCheck, List, Pencil, Sparkles, Table, type LucideIcon } from "lucide-react";

import { workText } from "@/i18n/messages/work";
import type { Schema } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";
import { isStaffRole } from "@/modules/spaces/types";

import type { QuizFormat } from "./quiz";

/**
 * Work kinds and workflows (preview `WORK_KINDS`, `WORKFLOWS`, `workflowsFor`).
 * A workflow is what a person starts ("Evidence review"); it produces an
 * Artifact of the matching `kind`. The workspace turns workflows on in
 * `WorkspaceSettings.workflows`; spaces narrow them by space type and role.
 */

export type ArtifactKind = NonNullable<Schema<"Artifact">["kind"]>;
export type WorkKind = Exclude<ArtifactKind, "FILE">;
export type WorkflowId = NonNullable<NonNullable<Schema<"WorkspaceSettings">["workflows"]>[number]["key"]>;

type Tone = "accent" | "success" | "warning" | "default";

export interface KindMeta {
  /** Label in lists and the Type filter. */
  label: string;
  icon: LucideIcon;
  tone: Tone;
  /** "Drafting the {noun}" while generating. */
  noun: string;
  /** Page layout of `/work/[id]`. */
  layout: "narrow" | "wide" | "doc";
}

/** Kind metadata whose `label` and `noun` read the active language when read. */
function kind(key: WorkKind | "WORK", meta: Omit<KindMeta, "label" | "noun">): KindMeta {
  return {
    ...meta,
    get label() {
      return textOf(workText).kinds[key].label;
    },
    get noun() {
      return textOf(workText).kinds[key].noun;
    },
  };
}

export const WORK_KINDS: Readonly<Record<WorkKind, KindMeta>> = {
  EVIDENCE_REVIEW: kind("EVIDENCE_REVIEW", { icon: Table, tone: "warning", layout: "wide" }),
  DRAFT: kind("DRAFT", { icon: Pencil, tone: "accent", layout: "doc" }),
  STUDY_GUIDE: kind("STUDY_GUIDE", { icon: BookOpen, tone: "success", layout: "narrow" }),
  QUIZ: kind("QUIZ", { icon: CircleCheck, tone: "accent", layout: "narrow" }),
};

const FALLBACK_KIND: KindMeta = kind("WORK", { icon: Sparkles, tone: "accent", layout: "narrow" });

export const isWorkKind = (kind: string | undefined | null): kind is WorkKind => !!kind && kind in WORK_KINDS;
export const kindMeta = (kind: string | undefined | null): KindMeta => (isWorkKind(kind) ? WORK_KINDS[kind] : FALLBACK_KIND);

export interface Workflow {
  id: WorkflowId;
  kind: WorkKind;
  label: string;
  desc: string;
  icon: LucideIcon;
  /** Preview space types the workflow belongs to; null = any space or none. */
  spaceTypes: readonly string[] | null;
  /** True when the workflow can run without a space ("No space — any knowledge I can read"). */
  allowsNoSpace: boolean;
}

/** Each workflow's fixed parts; its label and description come from the catalog when it is read (`workflowOf`). */
const WORKFLOW_DEFS: Readonly<Record<WorkflowId, Omit<Workflow, "id" | "label" | "desc">>> = {
  STUDY_GUIDE: { kind: "STUDY_GUIDE", icon: BookOpen, spaceTypes: ["course"], allowsNoSpace: false },
  QUIZ: { kind: "QUIZ", icon: CircleCheck, spaceTypes: ["course"], allowsNoSpace: false },
  EVIDENCE_REVIEW: { kind: "EVIDENCE_REVIEW", icon: Table, spaceTypes: ["research", "project", "team"], allowsNoSpace: false },
  DRAFT: { kind: "DRAFT", icon: Pencil, spaceTypes: null, allowsNoSpace: true },
};

/** The staff variant of QUIZ inside a space the caller runs (preview workflow `quiz`). */
const STAFF_QUIZ_ICON = List;

/** Preview order: learning first, then research. */
const ORDER: readonly WorkflowId[] = ["STUDY_GUIDE", "QUIZ", "EVIDENCE_REVIEW", "DRAFT"];

type Space = Schema<"Space">;
type Settings = Schema<"WorkspaceSettings"> | null | undefined;

/** The caller runs the space (lead or staff): answers questions, publishes work. */
export const isSpaceStaff = (space: Space | null | undefined) => isStaffRole(space?.callerRole);

/**
 * Workflows the workspace turns on (`settings.workflows[].enabled`). A workspace that never
 * configured workflows (empty list) offers all of them, like the preview's template default.
 */
export function enabledWorkflowIds(settings: Settings): WorkflowId[] {
  const list = settings?.workflows ?? [];
  if (!list.length) return [...ORDER];
  const on = new Set(list.filter((w) => w.enabled !== false && w.key).map((w) => w.key as WorkflowId));
  return ORDER.filter((id) => on.has(id));
}

/** Whether a space type key is one the workflow is scoped to. Unknown (custom) space types accept every workflow. */
function fitsSpaceType(def: (typeof WORKFLOW_DEFS)[WorkflowId], spaceType: string | undefined): boolean {
  if (!def.spaceTypes || !spaceType) return true;
  const known = new Set(Object.values(WORKFLOW_DEFS).flatMap((d) => d.spaceTypes ?? []));
  return !known.has(spaceType) || def.spaceTypes.includes(spaceType);
}

/** Whether `space` can host the workflow: a member, a fitting space type, and the right role (study guides are for learners). */
export function spaceFits(id: WorkflowId, space: Space): boolean {
  if (!space.callerRole || !fitsSpaceType(WORKFLOW_DEFS[id], space.spaceType)) return false;
  return id !== "STUDY_GUIDE" || !isSpaceStaff(space);
}

export interface WorkflowScope {
  /** The caller's spaces; without a `space`, a space-scoped workflow needs one that fits. */
  mySpaces?: readonly Space[];
  /** Spaces module on; when off, every workflow runs without a space. */
  spacesOn?: boolean;
}

/**
 * Workflows the caller can start, optionally inside `space` (preview `workflowsFor`).
 * Inside a space the caller must be a member; QUIZ reads "Quiz for students" for staff.
 * Without a space, pass `scope` to keep only workflows the caller has somewhere to run.
 */
export function workflowsFor(settings: Settings, space?: Space | null, scope?: WorkflowScope): Workflow[] {
  return enabledWorkflowIds(settings)
    .filter((id) => {
      if (space) return spaceFits(id, space);
      if (!scope || scope.spacesOn === false || !WORKFLOW_DEFS[id].spaceTypes) return true;
      return (scope.mySpaces ?? []).some((s) => spaceFits(id, s));
    })
    .flatMap((id) => workflowOf(id, space, scope) ?? []);
}

/**
 * The workflow definition for an id (regardless of whether it is on). QUIZ is "Quiz for students"
 * in a space the caller runs, or — without a space — when every fitting space is one they run.
 */
export function workflowOf(id: string | undefined | null, space?: Space | null, scope?: WorkflowScope): Workflow | null {
  if (!id || !(id in WORKFLOW_DEFS)) return null;
  const key = id as WorkflowId;
  const def = WORKFLOW_DEFS[key];
  const fitting = (scope?.mySpaces ?? []).filter((s) => spaceFits(key, s));
  const staff = space ? isSpaceStaff(space) : fitting.length > 0 && fitting.every(isSpaceStaff);
  const text = textOf(workText).workflows;
  return key === "QUIZ" && staff ? { id: key, ...def, ...text.staffQuiz, icon: STAFF_QUIZ_ICON } : { id: key, ...def, ...text[key] };
}

/** Whether the workflow may run without a space ("No space — any knowledge I can read"). */
export const runsWithoutSpace = (id: WorkflowId, spacesOn: boolean) => !spacesOn || WORKFLOW_DEFS[id].allowsNoSpace;

/** Shared URL: `/work/new?workflow=&space=&docs=` (wave-2 contract). IDs are bare. */
export function newWorkHref({ workflow, space, docs, title }: { workflow?: WorkflowId; space?: string | null; docs?: readonly string[]; title?: string } = {}): string {
  const q = new URLSearchParams();
  if (workflow) q.set("workflow", workflow);
  if (space) q.set("space", space.split("/").pop() ?? space);
  if (docs?.length) q.set("docs", docs.map((d) => d.split("/").pop() ?? d).join(","));
  if (title) q.set("title", title);
  const s = q.toString();
  return s ? `/work/new?${s}` : "/work/new";
}

/** A quiz's setup, to set Practice up again in New chat ("New quiz", "Add documents"); each part is optional. */
export interface PracticeSetup {
  count?: number | "auto";
  mix?: "easy" | "balanced" | "hard";
  format?: QuizFormat;
  minutes?: number;
  focus?: string;
}

/**
 * New chat in Practice with these documents and setup: `/chat?mode=practice&doc=a,b&count=&mix=&format=&minutes=&q=`
 * (`q` is the composer's text: only ever the focus the person typed — the quiz's stored `Focus:` line — never its title
 * or its documents' names). ChatHome reads it once and ignores values Practice doesn't offer. IDs are bare.
 */
export function practiceHref(docs: readonly string[] = [], { count, mix, format, minutes, focus }: PracticeSetup = {}): string {
  const q = new URLSearchParams({ mode: "practice" });
  const ids = docs.map((d) => d.split("/").pop() ?? d).filter(Boolean);
  if (ids.length) q.set("doc", ids.join(","));
  if (count) q.set("count", String(count));
  if (mix) q.set("mix", mix);
  if (format) q.set("format", format);
  if (minutes) q.set("minutes", String(minutes));
  if (focus?.trim()) q.set("q", focus.trim());
  return `/chat?${q.toString().replace(/%2C/g, ",")}`;
}

/** A report's setup, to set Report up again in New chat (Change setup); each part is optional. */
export interface ReportSetupLink {
  /** The `Report:` line's value. */
  type?: string;
  /** The person's own words (the composer's text). */
  topic?: string;
  /** Bare ID of the document that is the author's unfinished text (it is also one of `docs`). */
  draft?: string;
  /** The `Layout:` line's value, when the report follows a department sample. */
  layout?: object | null;
}

/** New chat in Report with these documents and setup: `/chat?mode=report&doc=a,b&type=&draft=&layout=&q=`. IDs are bare. */
export function reportHref(docs: readonly string[] = [], { type, topic, draft, layout }: ReportSetupLink = {}): string {
  const q = new URLSearchParams({ mode: "report" });
  const ids = docs.map((d) => d.split("/").pop() ?? d).filter(Boolean);
  if (ids.length) q.set("doc", ids.join(","));
  if (type) q.set("type", type);
  if (draft) q.set("draft", draft.split("/").pop() ?? draft);
  if (layout) q.set("layout", JSON.stringify(layout));
  if (topic?.trim()) q.set("q", topic.trim());
  return `/chat?${q.toString().replace(/%2C/g, ",")}`;
}

/**
 * New chat with a template chosen (the Work page's "Make something new" row; contract §G): a QUIZ template opens
 * Practice, a DRAFT one Report, `template` its key. ChatHome reads it once (`practiceFromParams`, `reportFromParams`).
 */
export function templateHref(template: Pick<Schema<"ArtifactTemplate">, "kind" | "key">): string {
  return `/chat?${new URLSearchParams({ mode: template.kind === "QUIZ" ? "practice" : "report", template: template.key ?? "" })}`;
}
