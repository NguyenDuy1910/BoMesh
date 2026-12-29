
import { BookIcon, CheckCircleIcon, type IconComponent, ListIcon, PencilIcon, TableIcon, WorkIcon } from "@/components/ui/icons";
import { workText } from "@/i18n/messages/work";
import type { Schema } from "@/lib/api/client";
import { textOf } from "@/lib/i18n";
import { modeHref } from "@/modules/chat/newChat";
import { isStaffRole } from "@/modules/spaces/types";

/**
 * Work kinds and workflows (preview `WORK_KINDS`, `WORKFLOWS`, `workflowsFor`).
 * A workflow produces an Artifact of the matching `kind`. The workspace turns workflows on in
 * `WorkspaceSettings.workflows`; spaces narrow them by space type and role. Work is made in New chat's assistant modes
 * (a mode whose templates are of a kind makes that kind; the server lists a mode while its workflow is on).
 */

export type ArtifactKind = NonNullable<Schema<"Artifact">["kind"]>;
export type WorkKind = Exclude<ArtifactKind, "FILE">;
export type WorkflowId = NonNullable<NonNullable<Schema<"WorkspaceSettings">["workflows"]>[number]["key"]>;

type Tone = "accent" | "success" | "warning" | "default";

export interface KindMeta {
  /** Label in lists and the Type filter. */
  label: string;
  icon: IconComponent;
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
  EVIDENCE_REVIEW: kind("EVIDENCE_REVIEW", { icon: TableIcon, tone: "warning", layout: "wide" }),
  DRAFT: kind("DRAFT", { icon: PencilIcon, tone: "accent", layout: "doc" }),
  STUDY_GUIDE: kind("STUDY_GUIDE", { icon: BookIcon, tone: "success", layout: "narrow" }),
  QUIZ: kind("QUIZ", { icon: CheckCircleIcon, tone: "accent", layout: "narrow" }),
};

const FALLBACK_KIND: KindMeta = kind("WORK", { icon: WorkIcon, tone: "accent", layout: "narrow" });

export const isWorkKind = (kind: string | undefined | null): kind is WorkKind => !!kind && kind in WORK_KINDS;
export const kindMeta = (kind: string | undefined | null): KindMeta => (isWorkKind(kind) ? WORK_KINDS[kind] : FALLBACK_KIND);

export interface Workflow {
  id: WorkflowId;
  kind: WorkKind;
  label: string;
  desc: string;
  icon: IconComponent;
  /** Preview space types the workflow belongs to; null = any space or none. */
  spaceTypes: readonly string[] | null;
}

/** Each workflow's fixed parts; its label and description come from the catalog when it is read (`workflowOf`). */
const WORKFLOW_DEFS: Readonly<Record<WorkflowId, Omit<Workflow, "id" | "label" | "desc">>> = {
  STUDY_GUIDE: { kind: "STUDY_GUIDE", icon: BookIcon, spaceTypes: ["course"] },
  QUIZ: { kind: "QUIZ", icon: CheckCircleIcon, spaceTypes: ["course"] },
  EVIDENCE_REVIEW: { kind: "EVIDENCE_REVIEW", icon: TableIcon, spaceTypes: ["research", "project", "team"] },
  DRAFT: { kind: "DRAFT", icon: PencilIcon, spaceTypes: null },
};

/** The staff variant of QUIZ inside a space the caller runs (preview workflow `quiz`). */
const STAFF_QUIZ_ICON = ListIcon;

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
function spaceFits(id: WorkflowId, space: Space): boolean {
  if (!space.callerRole || !fitsSpaceType(WORKFLOW_DEFS[id], space.spaceType)) return false;
  return id !== "STUDY_GUIDE" || !isSpaceStaff(space);
}

/**
 * Workflows the workspace has on, optionally inside `space` (preview `workflowsFor`).
 * Inside a space the caller must be a member; QUIZ reads "Quiz for students" for staff.
 */
export function workflowsFor(settings: Settings, space?: Space | null): Workflow[] {
  return enabledWorkflowIds(settings)
    .filter((id) => !space || spaceFits(id, space))
    .flatMap((id) => workflowOf(id, space) ?? []);
}

/** The workflow definition for an id (regardless of whether it is on). QUIZ is "Quiz for students" in a space the caller runs. */
export function workflowOf(id: string | undefined | null, space?: Space | null): Workflow | null {
  if (!id || !(id in WORKFLOW_DEFS)) return null;
  const key = id as WorkflowId;
  const def = WORKFLOW_DEFS[key];
  const text = textOf(workText).workflows;
  return key === "QUIZ" && isSpaceStaff(space) ? { id: key, ...def, ...text.staffQuiz, icon: STAFF_QUIZ_ICON } : { id: key, ...def, ...text[key] };
}

/**
 * New chat in its default mode with these documents chosen, asking in `space`, and `question` waiting in the box
 * (never sent): `/chat?doc=a,b&space=&q=`. IDs are bare.
 */
export function askDocsHref(docs: readonly string[] = [], { space, question }: { space?: string | null; question?: string } = {}): string {
  return modeHref(null, { docs, space, q: question });
}
