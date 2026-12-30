"use client";

import { Button } from "@heroui/react";
import Link from "next/link";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";

import { EmptyState, IconButton, LinkButton, SectionTabs } from "@/components/ui";
import {
  AlertIcon,
  CheckCircleIcon,
  FileTextIcon,
  type IconComponent,
  ImageIcon,
  PencilIcon,
  PlusIcon,
  QuoteIcon,
  RetryIcon,
  TrashIcon,
  UserIcon,
  XIcon,
} from "@/components/ui/icons";
import { reportText } from "@/i18n/messages/report";
import { workText } from "@/i18n/messages/work";
import { activeLang } from "@/lib/i18n";
import { GAP } from "@/modules/editor/grammar";

import { VersionList } from "../components/VersionList";
import { DocxLayoutError, LAYOUT_LIMITS, REPORT_FONTS, layoutFromSample, readSampleFile, type LayoutNote, type PageNumber, type ReportHeader } from "../docx-layout";
import { anchors, useLayout, useReview, useSaved, useTools, useUi, type PlacedCheck, type ReportTab } from "./context";
import { CoverPage } from "./Document";
import {
  COVER_TEXTS,
  FRONT_PARTS,
  MAX_REFERENCES,
  MAX_STUDENTS,
  STANDARD,
  addReference,
  citationCount,
  editReference,
  removeReference,
  revisionNote,
  setCover,
  setLayout,
  setStudents,
  toggleFront,
  type Check,
  type CoverText,
  type Layout,
  type Student,
} from "./model";
import { AutoTextArea, Pick, useBuffered } from "./parts";

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Brings the panel's element marked `data-focus={ui.focus}` into view and focuses it, once per request. */
function usePanelFocus() {
  const { setUi } = useTools();
  const ui = useUi();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ui.focus) return;
    const el = root.current?.querySelector<HTMLElement>(`[data-focus="${CSS.escape(ui.focus)}"]`);
    if (el) {
      el.scrollIntoView({ block: "center" });
      el.focus({ preventScroll: true });
    }
    setUi({ focus: undefined });
  }, [ui.focus, setUi]);
  return root;
}

/* ═══════════════ Check ═══════════════ */

const CHECK_ICON: Record<Check["code"], IconComponent> = {
  cover_gap: UserIcon,
  front_gap: PencilIcon,
  section_empty: PencilIcon,
  section_gap: PencilIcon,
  reference_incomplete: QuoteIcon,
  citation_unknown: QuoteIcon,
  crossref_unknown: ImageIcon,
  caption_unmentioned: ImageIcon,
  figure_missing_file: ImageIcon,
  name_duplicate: ImageIcon,
};

/**
 * What still needs the person, one line each, gathered under the part it is in. A line goes to its place: a gap comes
 * selected, ready to be typed over.
 */
function CheckPanel() {
  const { t, jump, reveal, setUi } = useTools();
  const { labels } = useLayout();
  const { checks, citationNumbers, references } = useReview();
  const c = t.check;
  const coverField = (key: string) => (key === "title" ? t.cover.reportTitle : key === "logo" ? t.doc.logo : key in t.cover ? String(t.cover[key as CoverText]) : key);
  const describe = (check: PlacedCheck): { text: string; go: () => void } => {
    const place = { section: check.section, block: check.block };
    switch (check.code) {
      case "cover_gap":
        return { text: check.key === "students" ? c.students : coverField(check.key ?? ""), go: () => setUi({ tab: "cover", drawer: "panel", focus: check.key ?? undefined }) };
      case "front_gap":
        return { text: labels.front[check.key as keyof typeof labels.front] ?? check.key ?? "", go: () => jump(anchors.front(check.key ?? "")) };
      case "section_empty":
        return { text: c.empty, go: () => reveal(place) };
      case "section_gap":
        return { text: check.detail.replace(/^\[[^:\]]*:?\s*|\]$/g, "") || c.gap, go: () => reveal({ ...place, gap: check.detail }) };
      case "reference_incomplete":
        return {
          text: c.incomplete(citationNumbers.get(check.key ?? "") ?? references.findIndex((r) => r.reference.key === check.key) + 1),
          go: () => setUi({ tab: "references", drawer: "panel", focus: check.key ?? undefined }),
        };
      case "citation_unknown":
        return { text: c.citation, go: () => reveal(place) };
      case "crossref_unknown":
        return { text: c.crossref, go: () => reveal(place) };
      case "caption_unmentioned":
        return { text: c.unmentioned(check.detail || t.table.untitled), go: () => reveal(place) };
      case "figure_missing_file":
        return { text: c.picture(check.detail || t.figure.untitled), go: () => reveal(place) };
      case "name_duplicate":
        return { text: c.duplicate(check.detail || (check.key ?? "")), go: () => reveal(place) };
    }
  };
  if (!checks.length) return <EmptyState icon={CheckCircleIcon} title={c.clearTitle} description={c.clearText} compact />;
  const groups: { key: string; title: string; checks: PlacedCheck[] }[] = [];
  for (const check of checks) {
    const [key, title] =
      check.code === "cover_gap"
        ? ["cover", t.contents.cover]
        : check.code === "front_gap"
          ? ["front", c.front]
          : check.code === "reference_incomplete"
            ? ["references", labels.references]
            : check.where
              ? [`s${check.where.index}`, `${check.where.number} ${check.where.title}`.trim()]
              : ["start", t.doc.preamble];
    const group = groups.find((g) => g.key === key);
    if (group) group.checks.push(check);
    else groups.push({ key, title, checks: [check] });
  }
  return (
    <>
      <h3 className="rp-panel__title">{c.title(checks.length)}</h3>
      {groups.map((group) => (
        <section key={group.key} className="rp-checks" aria-label={group.title}>
          <h4 className="rp-checks__part" translate="no">
            <span className="grow truncate">{group.title}</span>
            <span className="rp-checks__n num">{group.checks.length}</span>
          </h4>
          <ul>
            {group.checks.map((check, i) => {
              const d = describe(check);
              const Icon = CHECK_ICON[check.code];
              return (
                <li key={i}>
                  <button type="button" className="rp-check" onClick={d.go}>
                    <Icon className="i i-sm rp-check__icon" aria-hidden />
                    <span className="rp-check__text" translate="no">
                      {d.text}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}

/* ═══════════════ Cover ═══════════════ */

function CoverField({ field, label, hint }: { field: CoverText; label: string; hint?: string }) {
  const { t, doc } = useTools();
  const { report } = useLayout();
  const stored = report.header[field] ?? "";
  const [typed, change] = useBuffered(stored, oneLine, (text) => doc.edit((r) => setCover(r, { [field]: text })));
  const id = `rp-cover-${field}`;
  return (
    <div className="field">
      <div className="rp-field__head">
        <label className="label" htmlFor={id}>
          {label}
        </label>
        <IconButton icon={XIcon} tip={t.cover.takeOff(label)} size="sm" onPress={() => doc.edit((r) => setCover(r, { [field]: undefined }))} />
      </div>
      <input id={id} className="input" data-focus={field} value={typed} translate="no" maxLength={500} aria-describedby={hint ? `${id}-hint` : undefined} onChange={(e) => change(e.target.value)} />
      {hint ? (
        <span className="description" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

function StudentRow({ student, n, onChange, onRemove }: { student: Student; n: number; onChange: (patch: Partial<Student>) => void; onRemove: () => void }) {
  const t = useTools().t.cover;
  const [name, setName] = useBuffered(student.name, oneLine, (text) => onChange({ name: text }));
  const [id, setId] = useBuffered(student.student_id, oneLine, (text) => onChange({ student_id: text }));
  return (
    <div className="rp-student">
      <input className="input grow" value={name} aria-label={t.studentName(n)} placeholder={t.namePlaceholder} translate="no" data-focus={n === 1 ? "students" : undefined} onChange={(e) => setName(e.target.value)} />
      <input className="input rp-student__id" value={id} aria-label={t.studentId(n)} placeholder={t.idPlaceholder} translate="no" onChange={(e) => setId(e.target.value)} />
      <IconButton icon={TrashIcon} tip={t.removeStudent(n)} size="sm" onPress={onRemove} />
    </div>
  );
}

/** The cover's form above its small live preview, and which front parts the report has. */
function CoverPanel() {
  const { t, doc } = useTools();
  const { report, labels } = useLayout();
  const c = t.cover;
  const h = report.header;
  const fieldLabel: Record<CoverText, string> = { school: c.school, faculty: c.faculty, kind_label: c.kind_label, course: c.course, title: c.reportTitle, supervisor: c.supervisor, class_code: c.class_code, place_date: c.place_date };
  const absent = COVER_TEXTS.filter((key) => h[key] === undefined);
  const storeStudents = (next: readonly Student[]) => doc.edit((r) => setStudents(r, next));
  return (
    <>
      <h3 className="rp-panel__title">{c.title}</h3>
      <p className="rp-panel__lead">{c.text}</p>
      <div className="rp-cover-preview" role="img" aria-label={c.preview}>
        <CoverPage small />
      </div>
      <div className="rp-form">
        {COVER_TEXTS.filter((key) => h[key] !== undefined).map((key) => (
          <CoverField key={key} field={key} label={fieldLabel[key]} hint={key === "school" ? c.schoolHint : undefined} />
        ))}
        <div className="field">
          <span className="label" id="rp-students-label">
            {c.students}
          </span>
          <div className="rp-students" role="group" aria-labelledby="rp-students-label">
            {h.students.map((s, i) => (
              <StudentRow key={i} student={s} n={i + 1} onChange={(patch) => storeStudents(h.students.map((x, j) => (j === i ? { ...x, ...patch } : x)))} onRemove={() => storeStudents(h.students.filter((_, j) => j !== i))} />
            ))}
          </div>
          {h.students.length < MAX_STUDENTS ? (
            <Button size="sm" variant="ghost" className="rp-form__add" data-focus={h.students.length ? undefined : "students"} onPress={() => storeStudents([...h.students, { name: "", student_id: "", work: "", share: "" }])}>
              <PlusIcon className="i" aria-hidden />
              {c.addStudent}
            </Button>
          ) : null}
        </div>
        {absent.length ? (
          <div className="field">
            <span className="label" id="rp-cover-add">
              {c.addField}
            </span>
            <div className="rp-chips" role="group" aria-labelledby="rp-cover-add">
              {absent.map((key) => (
                <button key={key} type="button" className="rv-chip" onClick={() => doc.edit((r) => setCover(r, { [key]: "" }))}>
                  <PlusIcon className="i i-sm" aria-hidden />
                  {fieldLabel[key]}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="field">
          <span className="label" id="rp-front-label">
            {c.front}
          </span>
          <span className="description">{c.frontText}</span>
          <div className="rp-chips" role="group" aria-labelledby="rp-front-label">
            {FRONT_PARTS.map((part) => {
              const on = h.front.includes(part);
              return (
                <button key={part} type="button" className="rv-chip" aria-pressed={on} translate="no" onClick={() => doc.edit((r) => toggleFront(r, part))}>
                  {on ? <CheckCircleIcon className="i i-sm" aria-hidden /> : <PlusIcon className="i i-sm" aria-hidden />}
                  {labels.front[part]}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}

/* ═══════════════ Layout ═══════════════ */

/** A number as the interface language writes it (a decimal comma in Vietnamese). */
const shown = (n: number) => (activeLang() === "vi" ? String(n).replace(".", ",") : String(n));
const LINES = [1, 1.15, 1.2, 1.3, 1.5, 2];
const SIZES = [12, 13, 14];
const SIDES = ["top", "bottom", "left", "right"] as const;

function MarginField({ side }: { side: (typeof SIDES)[number] }) {
  const { t, doc } = useTools();
  const { report } = useLayout();
  const stored = shown(report.header.layout[side]);
  const [typed, setTyped] = useState(stored);
  useEffect(() => setTyped(stored), [stored]);
  const [min, max] = LAYOUT_LIMITS.margin;
  /** A margin is applied when what is typed is a number the report offers; anything else waits for more typing. */
  const change = (text: string) => {
    setTyped(text);
    const n = Number(text.trim().replace(",", "."));
    if (text.trim() && Number.isFinite(n) && n >= min && n <= max) doc.edit((r) => setLayout(r, { [side]: n }));
  };
  return (
    <label className="field rp-margin">
      <span className="t-xs muted">{t.layout[side]}</span>
      <input className="input num" inputMode="decimal" value={typed} onChange={(e) => change(e.target.value)} onBlur={() => setTyped(shown(report.header.layout[side]))} />
    </label>
  );
}

/** Font, size, line spacing, margins, page number and header: one layout for the whole report. */
function LayoutPanel() {
  const { t, doc } = useTools();
  const { report } = useLayout();
  const l = t.layout;
  const layout = report.header.layout;
  const set = (patch: Partial<Layout>) => doc.edit((r) => setLayout(r, patch));
  const file = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [sample, setSample] = useState<{ name: string; notes: LayoutNote[] } | { error: string } | null>(null);
  const readSample = async (picked: File | undefined) => {
    if (!picked) return;
    setReading(true);
    setSample(null);
    try {
      const read = layoutFromSample(await readSampleFile(picked));
      set(read.layout);
      setSample({ name: picked.name, notes: read.notes });
    } catch (error) {
      if (!(error instanceof DocxLayoutError)) throw error;
      setSample({ error: l.sampleErrors[error.reason] });
    } finally {
      setReading(false);
    }
  };
  const row = (label: string, control: ReactNode) => (
    <div className="rp-row">
      <span className="label">{label}</span>
      {control}
    </div>
  );
  const lines = LINES.includes(layout.line) ? LINES : [...LINES, layout.line].sort((a, b) => a - b);
  const sizes = SIZES.includes(layout.size) ? SIZES : [...SIZES, layout.size].sort((a, b) => a - b);
  const isStandard = (Object.keys(STANDARD) as (keyof Layout)[]).every((key) => layout[key] === STANDARD[key]);
  return (
    <>
      <h3 className="rp-panel__title">{l.title}</h3>
      <p className="rp-panel__lead">{l.text}</p>
      <div className="rp-form">
        {row(l.font, <Pick label={l.font} value={layout.font} options={REPORT_FONTS.map((f) => ({ value: f, label: f }))} onChange={(font) => set({ font })} />)}
        {row(l.size, <Pick label={l.size} value={String(layout.size)} options={sizes.map((s) => ({ value: String(s), label: shown(s) }))} onChange={(size) => set({ size: Number(size) })} />)}
        {row(l.line, <Pick label={l.line} value={String(layout.line)} options={lines.map((s) => ({ value: String(s), label: shown(s) }))} onChange={(line) => set({ line: Number(line) })} />)}
        {row(
          l.pageNumber,
          <Pick<PageNumber> label={l.pageNumber} value={layout.page_number} options={(Object.keys(l.pageNumbers) as PageNumber[]).map((value) => ({ value, label: l.pageNumbers[value] }))} onChange={(page_number) => set({ page_number })} />,
        )}
        {row(l.header, <Pick<ReportHeader> label={l.header} value={layout.header} options={(Object.keys(l.headers) as ReportHeader[]).map((value) => ({ value, label: l.headers[value] }))} onChange={(header) => set({ header })} />)}
        <fieldset className="rp-margins">
          <legend className="label">{l.margins}</legend>
          <div className="rp-margins__grid">
            {SIDES.map((side) => (
              <MarginField key={side} side={side} />
            ))}
          </div>
          <span className="description">{l.marginRange}</span>
        </fieldset>
        <input
          ref={file}
          type="file"
          accept=".docx,.doc"
          hidden
          onChange={(e) => {
            void readSample(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <Button variant="secondary" onPress={() => file.current?.click()} isPending={reading}>
          <FileTextIcon className="i" aria-hidden />
          {reading ? l.reading : l.fromSample}
        </Button>
        {sample && "error" in sample ? (
          <p className="field-error" role="alert">
            <AlertIcon className="i" aria-hidden />
            <span>{sample.error}</span>
          </p>
        ) : sample ? (
          <div className="rp-sample" role="status">
            <p className="medium" translate="no">
              {l.sampleDone(sample.name)}
            </p>
            {sample.notes.length ? (
              <ul>
                {sample.notes.map((note) => (
                  <li key={note.field}>
                    {l.sampleNote({
                      field: l.fields[note.field],
                      read: note.read === null ? null : typeof note.read === "number" ? shown(note.read) : (l.pageNumbers[note.read as PageNumber] ?? note.read),
                      used: typeof note.used === "number" ? shown(note.used) : (l.pageNumbers[note.used as PageNumber] ?? note.used),
                    })}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        {isStandard ? (
          <p className="description">{l.isStandard}</p>
        ) : (
          <LinkButton size="sm" icon={RetryIcon} onPress={() => set({ ...STANDARD })}>
            {l.standard}
          </LinkButton>
        )}
      </div>
    </>
  );
}

/* ═══════════════ References ═══════════════ */

function ReferenceCard({ entry }: { entry: { reference: { key: string; text: string; source?: string }; n: number; cited: boolean } }) {
  const { t, doc, removeWithUndo } = useTools();
  const { report } = useLayout();
  const { reference, n, cited } = entry;
  const r = t.references;
  const [typed, change] = useBuffered(reference.text, oneLine, (text) => doc.edit((x) => editReference(x, reference.key, text)));
  const incomplete = !reference.text.trim() || GAP.test(reference.text);
  const remove = () => {
    const count = citationCount(report, reference.key);
    removeWithUndo(count ? r.removedCited(count) : r.removed, (x) => removeReference(x, reference.key));
  };
  return (
    <li className={incomplete ? "rp-ref is-incomplete" : "rp-ref"}>
      <span className="rp-ref__n num" aria-hidden>
        [{n}]
      </span>
      <div className="grow">
        <AutoTextArea className="rp-ref__text" data-focus={reference.key} aria-label={r.entry(n)} value={typed} translate="no" rows={2} maxLength={500} onText={change} />
        <div className="rp-ref__meta">
          {incomplete ? (
            <span className="rp-ref__tag is-warning">
              <AlertIcon className="i i-sm" aria-hidden />
              {r.incomplete}
            </span>
          ) : null}
          {cited ? null : <span className="rp-ref__tag">{r.uncited}</span>}
          {reference.source ? (
            <Link className="link-button rp-ref__open" href={reference.source}>
              {r.open}
            </Link>
          ) : null}
          <span className="grow" />
          <IconButton icon={TrashIcon} tip={r.remove} size="sm" onPress={remove} />
        </div>
      </div>
    </li>
  );
}

/** The reference list, numbered as cited: each text editable, its source opening the document, incomplete ones marked. */
function ReferencesPanel() {
  const { t, doc, setUi } = useTools();
  const { references } = useReview();
  const r = t.references;
  const [text, setText] = useState("");
  const add = () => {
    const clean = oneLine(text);
    if (!clean) return;
    let key = "";
    const done = doc.edit((x) => {
      const added = addReference(x, clean);
      key = added.key;
      return added.report;
    });
    if (!done) return;
    setText("");
    setUi({ focus: key });
  };
  return (
    <>
      <h3 className="rp-panel__title">{r.title}</h3>
      <p className="rp-panel__lead">{r.text}</p>
      {references.length ? (
        <ol className="rp-reflist">
          {references.map((entry) => (
            <ReferenceCard key={entry.reference.key} entry={entry} />
          ))}
        </ol>
      ) : (
        <EmptyState icon={QuoteIcon} title={r.emptyTitle} description={r.emptyText} compact />
      )}
      {references.length < MAX_REFERENCES ? (
        <form
          className="rp-ref-new"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <label className="label" htmlFor="rp-ref-new">
            {r.addLabel}
          </label>
          <AutoTextArea id="rp-ref-new" className="textarea" value={text} placeholder={r.addPlaceholder} translate="no" rows={2} maxLength={500} onText={setText} />
          <Button size="sm" variant="secondary" type="submit" isDisabled={!oneLine(text)}>
            <PlusIcon className="i" aria-hidden />
            {r.add}
          </Button>
        </form>
      ) : null}
    </>
  );
}

/* ═══════════════ Versions ═══════════════ */

/** The summaries this app stores with a person's own save, in every interface language. */
const OWN_EDITS = [reportText.vi.save.yourEdits, reportText.en.save.yourEdits, workText.vi.draft.yourEdits, workText.en.draft.yourEdits];

function VersionsPanel() {
  const { t, doc, refresh } = useTools();
  const { canEdit } = useLayout();
  const { artifact } = useSaved();
  const v = t.versions;
  /** A version in the interface's words: what the assistant wrote, a restore, the person's own edits. */
  const labelOf = (summary: string): string | null => {
    const note = revisionNote(summary, OWN_EDITS);
    if (!note) return null;
    if (note.what === "edits") return t.save.yourEdits;
    if (note.what === "wrote") return v.wrote(note.title);
    return note.what === "paragraph" ? v.paragraph[note.action] : v[note.what];
  };
  return (
    <>
      <h3 className="rp-panel__title">{t.versions.title}</h3>
      <p className="rp-panel__lead">{t.versions.text}</p>
      <div className="rp-versions">
        <VersionList
          artifact={artifact}
          canEdit={canEdit}
          beforeRestore={async () => {
            await doc.flush();
          }}
          onRestored={(next) => refresh(next)}
          labelOf={labelOf}
        />
      </div>
    </>
  );
}

/* ═══════════════ The panel ═══════════════ */

/** The one panel beside the report: Check · Cover · Layout · References · Versions. Readers get the lists, not the forms. */
export const ReportPanel = memo(function ReportPanel() {
  const { t, setUi } = useTools();
  const ui = useUi();
  const { canEdit } = useLayout();
  const { checks } = useReview();
  // Versions are opened from the page's ⋯: a tab only while they are being read.
  const tabs: ReportTab[] = canEdit ? ["check", "cover", "layout", "references", ...(ui.tab === "versions" ? (["versions"] as const) : [])] : ["check", "versions"];
  const tab = tabs.includes(ui.tab) ? ui.tab : "check";
  const root = usePanelFocus();
  return (
    <div className="rp-panel" ref={root}>
      <SectionTabs
        className="rp-panel__tabs"
        label={t.panel.label}
        active={tab}
        onChange={(id) => setUi({ tab: id as ReportTab })}
        items={tabs.map((id) => ({ id, label: t.panel[id], count: id === "check" && checks.length ? checks.length : null }))}
      />
      <div className="rp-panel__body" role="tabpanel" aria-label={t.panel[tab]}>
        {tab === "check" ? <CheckPanel /> : tab === "cover" ? <CoverPanel /> : tab === "layout" ? <LayoutPanel /> : tab === "references" ? <ReferencesPanel /> : <VersionsPanel />}
      </div>
    </div>
  );
});
