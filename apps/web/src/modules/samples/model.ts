/**
 * What the interface says of a sample, and which ones a place shows. Pure (runs under `node --test`).
 */
import { samplesText } from "@/i18n/messages/samples";
import { textOf } from "@/lib/i18n";
import { kindTone, type TemplateTone } from "@/modules/templates/tones";

import type { Sample, SampleKind } from "./api";

/** "5 câu, mức dễ", "15 câu, mức vừa, 30 phút": how a sample quiz was set up. */
export function quizSetup(s: Sample): string {
  const t = textOf(samplesText).setup;
  const { questionCount, difficulty, timeLimitMinutes } = s.outline ?? {};
  return [questionCount ? t.questions(questionCount) : "", difficulty ? t.level[difficulty] : "", timeLimitMinutes ? t.minutes(timeLimitMinutes) : ""].filter(Boolean).join(", ");
}

/** A sample's colour: its kind's, as Work wears it. A timed quiz is an exam. */
export function sampleTone(s: Sample): TemplateTone {
  if (s.kind === "QUIZ") return s.outline?.timeLimitMinutes ? "purple" : kindTone("QUIZ");
  return s.kind === "REPORT" ? kindTone("DRAFT") : "teal";
}

/** The first part of a location ("Trang 5 · Điều 18"), inside a sentence: "trang 5". */
export function placeInSource(location: string | undefined): string {
  const first = location?.split(" · ")[0]?.trim() ?? "";
  return first.charAt(0).toLowerCase() + first.slice(1);
}

/** One sample per kind asked for: the featured one, else the first of its kind; a kind asked for twice gives two. */
export function samplesOfKinds(samples: readonly Sample[], kinds: readonly SampleKind[]): Sample[] {
  const taken = new Set<Sample>();
  return kinds.flatMap((kind) => {
    const next = samples.find((s) => s.kind === kind && s.featured && !taken.has(s)) ?? samples.find((s) => s.kind === kind && !taken.has(s));
    if (!next) return [];
    taken.add(next);
    return [next];
  });
}

/** The request that makes `template` from a sample's document; undefined when the document doesn't fit it. */
function requestFor(s: Sample, template: string): string | undefined {
  return s.template === template ? (s.prompt ?? "") : s.starts?.find((x) => x.template === template)?.prompt;
}

/** The samples whose document a template can start from, each document once. */
export function samplesFor(samples: readonly Sample[], template: string): Sample[] {
  const fits = samples.filter((s) => requestFor(s, template) !== undefined);
  return fits.filter((s, i) => fits.findIndex((x) => x.source?.fileName === s.source?.fileName) === i);
}

/**
 * What a quick start sends for a template: the chosen sample (its ID) when its document fits, else the one made with the
 * template, else one whose document fits it (`starts`).
 */
export function sampleStart(samples: readonly Sample[], template: string, chosen?: string): { sample: Sample; prompt: string } | null {
  const fits = samples.filter((s) => requestFor(s, template) !== undefined);
  const sample = fits.find((s) => s.name === `samples/${chosen}`) ?? fits.find((s) => s.template === template) ?? fits[0];
  return sample ? { sample, prompt: requestFor(sample, template) ?? "" } : null;
}

/**
 * The sample's request for the person's own file: the same settings, none of the sample's subject. An answer's question is
 * asked as it is (another school's rules answer the same question). `template` is the report template's title.
 */
export function ownFileRequest(s: Sample, template?: string): string {
  const t = textOf(samplesText).request;
  if (s.kind === "QUIZ") return t.quiz({ setup: quizSetup(s) });
  if (s.kind === "REPORT") return t.report({ type: template ? template.charAt(0).toLowerCase() + template.slice(1) : t.anyReport });
  return s.preview?.prompt || s.prompt || "";
}
