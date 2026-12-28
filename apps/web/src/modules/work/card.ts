import { workText } from "@/i18n/messages/work";
import { plural } from "@/lib/format";
import { textOf } from "@/lib/i18n";

import { kindMeta } from "./kinds";
import type { Artifact } from "./model";
import type { QuizFormat } from "./quiz";

/** What a Work card says about a piece of work (preview `cardFace`), from the list alone (`Artifact.outline`). */
export interface CardFace {
  /** The look of the line on top: a quiz by how it is taken, a report, else its kind. */
  look: "practice" | "exam" | "report" | "kind";
  label: string;
  title: string;
  /** What is inside: a quiz's topics, a report's own title (else the kind of report). */
  detail: string;
  /** How long it is: "10 questions", "4 chapters". */
  size: string;
}

/** The names the assistant and older versions give a quiz start with how it is taken ("Practice — …"), in either
 *  language; the card's top line says that instead. */
const MADE_NAMES = [workText.vi, workText.en].flatMap(({ quiz }) => (["practice", "exam"] as const).map((format) => ({ format, start: new RegExp(`^${quiz.formats[format]}\\s+[—–-]\\s+(?=\\S)`) })));

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" }) === 0;

/** `format`: how the viewer takes this quiz, when they started it on this device. */
export function cardFace(a: Artifact, format?: QuizFormat | null): CardFace {
  const t = textOf(workText);
  const name = a.displayName ?? "";
  const { questionCount, topics, title, typeLabel, chapterCount } = a.outline ?? {};
  if (a.kind === "QUIZ") {
    const made = MADE_NAMES.find(({ start }) => start.test(name));
    const how = made?.format ?? format ?? null;
    return {
      look: how ?? "kind",
      label: how ? t.quiz.formats[how] : kindMeta(a.kind).label,
      title: made ? name.replace(made.start, "") : name,
      detail: (topics ?? []).join(", "),
      size: questionCount ? plural(questionCount, "question") : "",
    };
  }
  if (isReport(a))
    return { look: "report", label: t.list.report, title: name, detail: title && !same(title, name) ? title : (typeLabel ?? ""), size: chapterCount ? plural(chapterCount, "chapter") : "" };
  return { look: "kind", label: kindMeta(a.kind).label, title: name, detail: "", size: "" };
}

/** The card's top line: what it is and how long. `headed`: the section's heading already says what it is, so only a mock
 *  exam (its section holds practice too) still does. */
export const cardLine = (face: CardFace, headed: boolean) => [headed && face.look !== "exam" && face.size ? "" : face.label, face.size].filter(Boolean).join(" · ");

/** A student report: the only DRAFT the server gives an outline. */
export const isReport = (a: Artifact) => a.kind === "DRAFT" && !!a.outline;
