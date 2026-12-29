/**
 * An operation's steps (WatchOperation `operation.step`) as the rail shows them. The server sends no label: a step's
 * words come from its kind, its subject and its count (api_design.md "Operations"), in the active language. Pure: no
 * React, no I/O.
 */

import type { FlowMessages } from "@/i18n/messages/flow";
import type { Schema } from "@/lib/api/client";

import type { FlowDoc, FlowKind, FlowStep } from "./types";

export type OperationStep = Schema<"OperationStep">;

const KIND: Record<NonNullable<OperationStep["kind"]>, FlowKind> = { READ: "read", SEARCH: "search", OUTLINE: "outline", WRITE: "write", CHECK: "check", SAVE: "save" };

/** The rail's kind of a server step (an unknown kind reads as writing). */
export function flowKind(kind: OperationStep["kind"]): FlowKind {
  return (kind && KIND[kind]) ?? "write";
}

/** A count the server gave whole: both numbers, and something to count. */
function countOf(step: OperationStep): FlowStep["count"] | undefined {
  const { done, total } = step.count ?? {};
  return typeof done === "number" && typeof total === "number" && total > 0 ? { done, total } : undefined;
}

/**
 * What a step says: READ "Reading {subject}", SEARCH "Looking in the library for {subject}", OUTLINE "Making the
 * outline", WRITE "Writing {subject}" — or, with a count and no subject, "Writing questions {done}/{total}" — CHECK
 * "Checking each answer {done}/{total}", SAVE "Saving". The same words while it runs and once it is done.
 */
export function stepLabel(t: FlowMessages, step: OperationStep): string {
  const subject = step.subject?.trim();
  const count = countOf(step);
  switch (step.kind) {
    case "READ":
      return subject ? t.step.reading(subject) : t.step.readingPlain;
    case "SEARCH":
      return subject ? t.step.searching(subject) : t.step.searchingPlain;
    case "OUTLINE":
      return t.step.outlining;
    case "CHECK":
      return count ? t.step.checking(count) : t.step.checkingPlain;
    case "SAVE":
      return t.step.saving;
    default:
      if (subject) return t.step.writing(subject);
      return count ? t.step.writingQuestions(count) : t.step.writingPlain;
  }
}

/**
 * The server's steps as rail steps, in the order given. A READ or SEARCH step's items become document cards through
 * `docs` (the page's loaded documents). An item it cannot resolve yet is a card named after a READ step (its subject
 * is the document's title); a search's unresolved items wait for their titles (the topic is not a document's name).
 */
export function flowSteps(t: FlowMessages, steps: readonly OperationStep[], docs: (item: string) => FlowDoc | undefined): FlowStep[] {
  return steps.map((s) => {
    const kind = flowKind(s.kind);
    const out: FlowStep = { name: s.name ?? "", kind, label: stepLabel(t, s), live: s.state === "RUNNING" };
    if (s.state === "FAILED") out.bad = true;
    const count = countOf(s);
    if (count) out.count = count;
    if ((kind === "read" || kind === "search") && s.items?.length) {
      const cards = s.items.flatMap((item) => docs(item) ?? (kind === "read" ? [{ item, title: s.subject?.trim() ?? "" }] : []));
      if (cards.length) out.docs = cards;
    }
    return out;
  });
}

/**
 * Reads that follow one another as one step: "Reading {document}" while it goes on, "Read 9 documents" once done, its
 * documents together (the one being read marked). It keeps the first read's name, so the row stays in place as
 * documents join it. A failed read stands on its own.
 */
export function groupReads(t: FlowMessages, steps: readonly FlowStep[]): FlowStep[] {
  const out: FlowStep[] = [];
  let group: { step: FlowStep; count: number } | null = null;
  for (const s of steps) {
    if (s.kind !== "read" || s.bad) {
      group = null;
      out.push(s);
      continue;
    }
    const docs = (s.docs ?? []).map((d) => (s.live ? { ...d, reading: true } : d));
    if (!group) {
      group = { step: { name: s.name, kind: "read", label: "", live: false, docs: [] }, count: 0 };
      out.push(group.step);
    }
    const { step } = group;
    group.count += Math.max(1, docs.length);
    step.docs = [...step.docs!.filter((d) => !docs.some((x) => x.item === d.item)), ...docs];
    step.live = s.live;
    step.label = s.live ? s.label : t.step.read(group.count);
  }
  return out;
}

/** `steps` with `step` in it: replaced where a step of the same name stands, else appended (order = first appearance). */
export function mergeStep(steps: readonly OperationStep[], step: OperationStep): OperationStep[] {
  const at = steps.findIndex((s) => s.name === step.name);
  if (at < 0) return [...steps, step];
  const next = steps.slice();
  next[at] = step;
  return next;
}
