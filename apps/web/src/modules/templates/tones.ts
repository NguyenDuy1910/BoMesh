/**
 * Template tones (contract §G): the eight hues a template tile or a Work card's kind icon is drawn in, each a pastel tile and
 * deep ink (`tokens.css --tone-<name>-bg/-fg`, class `tone-<name>` in components.css). A profile declares its tone; one
 * that names none, or a name this version doesn't know, gets a hue by its position in the list, so a row of tiles is
 * never two of the same grey.
 */
export const TEMPLATE_TONES = ["blue", "orange", "green", "purple", "red", "pink", "teal", "amber"] as const;
export type TemplateTone = (typeof TEMPLATE_TONES)[number];

const isTemplateTone = (tone: string): tone is TemplateTone => (TEMPLATE_TONES as readonly string[]).includes(tone);

/** The tone a template declares, else the palette by index. */
export function templateTone(tone: string | undefined, index: number): TemplateTone {
  return tone && isTemplateTone(tone) ? tone : TEMPLATE_TONES[((index % TEMPLATE_TONES.length) + TEMPLATE_TONES.length) % TEMPLATE_TONES.length];
}

/** The class that sets `--tone-bg` / `--tone-fg` for a tone. */
export const toneClass = (tone: TemplateTone) => `tone-${tone}`;

/** A work kind's accent (its Work card's icon square): one tone per kind, the same wherever the kind is shown. */
const KIND_TONES: Readonly<Record<string, TemplateTone>> = { DRAFT: "blue", QUIZ: "amber", STUDY_GUIDE: "green", EVIDENCE_REVIEW: "teal" };

export function kindTone(kind: string | undefined | null): TemplateTone {
  return (kind && KIND_TONES[kind]) || "purple";
}
