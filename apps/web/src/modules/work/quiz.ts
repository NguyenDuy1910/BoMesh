/**
 * Quiz grammar: the one place that reads and writes a quiz's Markdown (api_design.md, Artifact), and the shape of the
 * paper a taker gets instead of it (ReadQuizPaper, GradeQuiz: no key before the answer is submitted).
 *
 * Canonical text, written only by the server or by `serializeQuiz`:
 *
 *     ## Questions
 *
 *     ### Topic
 *
 *     1. Question?
 *        A. …
 *        B. …
 *        C. …
 *        D. …
 *
 *     ## Answer key
 *
 *     1. B — Explanation, one to three sentences. [Document title, p. 14](/doc/{item}?rev=…&ver=…&ref=…&quote=…&loc=…&hl=…)
 *
 * A key line may end without a link: the question was written from general knowledge (a topic with nothing in the
 * library), and views say so where the source would be. Formulas are LaTeX between `$…$` in a question, its options and
 * its explanation (`components/MathText.tsx` typesets them). Topics are optional when reading, so quizzes written
 * before them (or by the assistant in chat) still open. The key may also be headed `## Đáp án` when a model translated
 * the heading.
 */

/** How a quiz is taken: graded after each answer, or a (possibly timed) paper graded on submit. */
export type QuizFormat = "practice" | "exam";

/** The passage a question came from: the Reader address of its citation (`readerHref`) and the link's label. */
export interface QuizSource {
  label: string;
  /** Always a `/doc/…` address; anything else is not kept. Empty behind a shared link, where a source is only named. */
  href: string;
}

export interface QuizQuestion {
  id: string;
  q: string;
  options: string[];
  /** Index of the correct answer; −1 when the key doesn't name it. */
  answer: number;
  explain: string;
  /** The part of the paper the question belongs to (`### Topic`). */
  topic?: string;
  source?: QuizSource;
}

export const QUIZ_KEYS = "ABCD";

/** A question as its taker gets it before submitting (ReadQuizPaper): never its answer, explanation or source. */
export interface PaperQuestion {
  /** `q<number>`, like the questions `parseQuiz` reads. */
  id: string;
  /** The number GradeQuiz names it by. */
  number: number;
  q: string;
  options: string[];
  topic?: string;
  /** A passage grounds it: its source is shown once it is graded (else it is general knowledge). */
  cited: boolean;
}

/** What grading one submitted question tells (GradeQuiz): what the graded paper shows of it. */
export interface QuizGrade {
  correct: boolean;
  /** Index of the correct option. */
  answer: number;
  explain: string;
  source?: QuizSource;
}

/** One part of the paper: the questions on one topic (`topic` absent for questions without one). */
export interface QuizPart<Q extends { topic?: string } = QuizQuestion> {
  topic?: string;
  questions: Q[];
}

/** The paper's parts: questions grouped by topic, in the order each topic first appears. */
export function quizParts<Q extends { topic?: string }>(qs: readonly Q[]): QuizPart<Q>[] {
  const parts = new Map<string | undefined, Q[]>();
  for (const q of qs) {
    const topic = q.topic?.trim() || undefined;
    const part = parts.get(topic);
    if (part) part.push(q);
    else parts.set(topic, [q]);
  }
  return [...parts].map(([topic, questions]) => (topic ? { topic, questions } : { questions }));
}

/** The paper: every gradable question (its key names the answer), part by part, numbered straight through. */
export function quizPaper(qs: readonly QuizQuestion[]): QuizQuestion[] {
  return quizParts(qs.filter((q) => q.answer >= 0)).flatMap((p) => p.questions);
}

/** ReadQuizPaper's questions as the take view reads them, part by part; a question without four options is left out. */
export function paperQuestions(qs: readonly { number?: number; topic?: string; text?: string; options?: readonly string[]; cited?: boolean }[]): PaperQuestion[] {
  const read = qs.flatMap(({ number, topic, text, options, cited }) =>
    number && text && options?.length === QUIZ_KEYS.length ? [{ id: `q${number}`, number, q: text, options: [...options], ...(topic ? { topic } : {}), cited: !!cited }] : [],
  );
  return quizParts(read).flatMap((p) => p.questions);
}

/** GradeQuiz's grades by question ID; a grade naming no option is left out, a source only when it is a Reader address. */
export function quizGrades(gs: readonly { question?: number; correct?: boolean; correctChoice?: string; explanation?: string; source?: { label?: string; uri?: string } }[]): Record<string, QuizGrade> {
  const grades: Record<string, QuizGrade> = {};
  for (const { question, correct, correctChoice, explanation, source } of gs) {
    const answer = correctChoice ? QUIZ_KEYS.indexOf(correctChoice) : -1;
    if (!question || answer < 0) continue;
    const href = source?.uri ?? "";
    grades[`q${question}`] = { correct: !!correct, answer, explain: explanation ?? "", ...(href.startsWith("/doc/") ? { source: { label: source?.label ?? "", href } } : {}) };
  }
  return grades;
}

/** What a question of a shared quiz is graded with on the device: its grade, short of the answer given. */
export type QuizKey = Readonly<Record<string, Omit<QuizGrade, "correct">>>;

/**
 * A quiz behind a public or invited link (ReadSharedContent): its paper, and the key that comes with it — whoever opens the
 * link practises without an account, so nothing is sent to be graded. A question that names no right option is left out.
 */
export function sharedPaper(
  qs: readonly { topic?: string; question?: string; options?: readonly string[]; correctOption?: number; explanation?: string; sourceDisplayName?: string }[],
): { paper: PaperQuestion[]; key: QuizKey } {
  const key: Record<string, Omit<QuizGrade, "correct">> = {};
  const read = qs.flatMap(({ topic, question, options = [], correctOption = -1, explanation = "", sourceDisplayName }, i): PaperQuestion[] => {
    if (!question || options.length < 2 || options.length > QUIZ_KEYS.length || !(correctOption in options)) return [];
    const id = `q${i + 1}`;
    key[id] = { answer: correctOption, explain: explanation, ...(sourceDisplayName ? { source: { label: sourceDisplayName, href: "" } } : {}) };
    return [{ id, number: i + 1, q: question, options: [...options], ...(topic ? { topic } : {}), cited: !!sourceDisplayName }];
  });
  return { paper: quizParts(read).flatMap((p) => p.questions), key };
}

/** Drops bold markers. It also eats `__` inside URLs, so links are read before it runs. */
const strip = (s: string) => s.replace(/\*\*|__/g, "").trim();

/** `## Answer key` (or `Answers`), as before: a heading or a line that starts with it. */
const ENGLISH_KEY = /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*answer(?:s|\s+key)\b/i;
// i18n-exempt: the answer-key heading a model wrote in Vietnamese, matched in quiz content, not interface text.
/** `## Đáp án` as a whole line only, so a question's own "Đáp án: B" line doesn't end the questions. */
const VIETNAMESE_KEY = /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*đáp\s+án\s*(?:\*\*)?\s*[:：]?\s*(?:\*\*)?\s*$/i;
const isKeyHeading = (line: string) => ENGLISH_KEY.test(line) || VIETNAMESE_KEY.test(line.normalize("NFC"));

/** A part heading: `### Topic`. A heading that starts with a number (or "Question 3") is a question, never a topic. */
const TOPIC = /^#{3,6}\s+(?!\d|q(?:uestion)?\s*\d)(.+?)\s*#*$/i;

/** A Markdown link ending the line; its label may escape `\`, `[` and `]`. */
const TRAILING_LINK = /\s*\[((?:\\.|[^\\\]])*)\]\(([^()\s]+)\)\s*$/;

/** Splits the trailing link off a key line; the source is kept only when it is a Reader address. */
function trailingSource(line: string): { rest: string; source?: QuizSource } {
  const m = TRAILING_LINK.exec(line);
  if (!m) return { rest: line };
  const rest = line.slice(0, m.index);
  const href = m[2];
  return href.startsWith("/doc/") ? { rest, source: { label: m[1].replace(/\\(.)/g, "$1").trim(), href } } : { rest };
}

/**
 * Reads a quiz the assistant wrote in Markdown. Returns `null` when the text
 * doesn't look like a multiple-choice quiz, so the page shows it as text.
 */
export function parseQuiz(markdown: string): QuizQuestion[] | null {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const keyStart = lines.findIndex(isKeyHeading);
  const body = keyStart >= 0 ? lines.slice(0, keyStart) : lines;
  const keyLines = keyStart >= 0 ? lines.slice(keyStart + 1) : [];
  const qs: QuizQuestion[] = [];
  let cur: QuizQuestion | null = null;
  let topic: string | undefined;
  for (const raw of body) {
    const line = raw.trim();
    if (!line) continue;
    const opt = /^[-*]?\s*\(?([A-Da-d])[.)]\s+(.+)$/.exec(line);
    if (opt && cur && cur.options.length < 4) {
      let text = strip(opt[2]);
      if (/[✓✔]|\(correct\)/i.test(text)) {
        cur.answer = cur.options.length;
        text = text.replace(/\s*([✓✔]|\(correct\))\s*/gi, " ").trim();
      }
      cur.options.push(text);
      continue;
    }
    const q = /^(?:#{1,6}\s*)?(?:\*\*)?\s*(?:Q(?:uestion)?\s*)?(\d+)[.):]\s*(?:\*\*)?\s*(.+)$/i.exec(line);
    if (q) {
      cur = { id: `q${q[1]}`, q: strip(q[2]), options: [], answer: -1, explain: "", ...(topic ? { topic } : {}) };
      qs.push(cur);
      continue;
    }
    const part = TOPIC.exec(line);
    if (part) {
      topic = strip(part[1]) || undefined;
      continue;
    }
    const inline = /^(?:\*\*)?\s*(?:correct\s+)?answer\s*[:：]\s*(?:\*\*)?\s*\(?([A-D])\b[).]?\s*(?:[—–:-]\s*)?(.*)$/i.exec(line);
    if (inline && cur) {
      cur.answer = QUIZ_KEYS.indexOf(inline[1].toUpperCase());
      if (inline[2]) cur.explain = strip(inline[2]);
      continue;
    }
    const explain = /^(?:\*\*)?\s*explanation\s*[:：]\s*(?:\*\*)?\s*(.+)$/i.exec(line);
    if (explain && cur) cur.explain = strip(explain[1]);
  }
  for (const raw of keyLines) {
    const { rest, source } = trailingSource(raw);
    const m = /^\s*[-*]?\s*(?:\*\*)?\s*(?:Q(?:uestion)?\s*)?(\d+)\s*[.):]?\s*(?:\*\*)?\s*[:–—-]?\s*\(?([A-Da-d])\b[).]?\s*(?:\*\*)?\s*(?:[—–:-]\s*)?(.*)$/i.exec(rest);
    if (!m) continue;
    const q = qs.find((x) => x.id === `q${m[1]}`);
    if (!q) continue;
    q.answer = QUIZ_KEYS.indexOf(m[2].toUpperCase());
    if (m[3]) q.explain = strip(m[3]);
    if (source) q.source = source;
  }
  const valid = qs.filter((q) => q.q && q.options.length >= 2);
  return valid.length && valid.length === qs.length ? valid : null;
}

/**
 * The canonical Markdown a quiz is stored as after a person edits it. Questions are written part by part, in the
 * order each topic first appears, and numbered straight through. A question without a topic can only sit before
 * the first `### Topic` (after it, it would be read back into that part), so those come first.
 */
export function serializeQuiz(qs: readonly QuizQuestion[]): string {
  const parts = new Map<string | undefined, QuizQuestion[]>([[undefined, []]]);
  for (const q of qs) {
    const topic = q.topic?.trim() || undefined;
    const part = parts.get(topic);
    if (part) part.push(q);
    else parts.set(topic, [q]);
  }
  const ordered = [...parts.values()].flat();
  const blocks: string[] = [];
  let topic: string | undefined;
  ordered.forEach((q, i) => {
    const next = q.topic?.trim() || undefined;
    if (next && next !== topic) blocks.push(`### ${next}`);
    topic = next;
    blocks.push([`${i + 1}. ${q.q}`, ...q.options.map((o, j) => `   ${QUIZ_KEYS[j]}. ${o}`)].join("\n"));
  });
  const key = ordered.map((q, i) => {
    const explain = q.explain ? ` — ${q.explain}` : "";
    const source = q.source ? ` [${q.source.label.replace(/[\\[\]]/g, "\\$&")}](${q.source.href})` : "";
    return `${i + 1}. ${q.answer >= 0 ? QUIZ_KEYS[q.answer] : "?"}${explain}${source}`;
  });
  return `## Questions\n\n${blocks.join("\n\n")}\n\n## Answer key\n\n${key.join("\n")}\n`;
}

/**
 * What ReviseArtifact is asked for one new question in place of question `n` (1-based): the `Replace: N` line the server
 * reads — every other question stays byte for byte — then, on one line, how the person wants the new one to differ.
 */
export function replaceInstructions(n: number, note = ""): string {
  const how = note.trim().replace(/\s+/g, " ");
  return how ? `Replace: ${n}\n${how}` : `Replace: ${n}`;
}
