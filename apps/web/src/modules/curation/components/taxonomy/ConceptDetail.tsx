"use client";

import { Button, Input, TextArea, TextField } from "@heroui/react";
import NextLink from "next/link";
import { useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";

import { Callout, EditableTitle, EmptyState, IconButton, StatusChip, toast } from "@/components/ui";
import { ArchiveIcon, ArrowLeftIcon, GitCompareIcon, ListTreeIcon, PlusIcon, TagIcon, TrashIcon, XIcon } from "@/components/ui/icons";
import { taxonomyText } from "@/i18n/messages/taxonomy";
import { fmtNum, plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import type { Concept, ConceptScheme } from "@/modules/knowledge/api";
import { conceptIcon } from "@/modules/knowledge/conceptIcon";
import { conceptHref } from "@/modules/knowledge/model";
import {
  conceptLabel,
  conceptLabels,
  conceptLook,
  conceptPathText,
  conceptsOf,
  conceptState,
  ancestorsOf,
  descendantsOf,
  isClassification,
  normLabel,
  resourceKey,
  schemeIconName,
  schemeOfConcept,
  type Taxonomy,
} from "@/modules/knowledge/taxonomy";

import { cleanLabel, depthOf, nameClash, relatedOf } from "../../governance";
import { taxonomyHref } from "../../model";
import { useConceptRules } from "../../queries";
import type { ConceptLabel, ConceptMapping } from "../../taxonomyApi";
import { PlainSelect } from "../parts";
import { ActionsMenu } from "../shared";
import { ColorPicker, DOT, IconPicker, Sec, useEditConcept, useRuleWhen, type TaxonomyAccess } from "./parts";

const LANGS = [
  ["vi", "vi"],
  ["en", "en"],
] as const;
/** Match kinds offered when adding a mapping (RELATED is shown as sent). */
const MATCH = ["EXACT", "CLOSE", "BROAD", "NARROW"] as const;
const MAX_PATTERNS = 20;

/** What a concept's ⋯ asks the scheme view to do (dialogs and held decisions live there). */
export interface ConceptActions {
  onSelect: (id: string) => void;
  onNew: (broader: string) => void;
  onReplace: (c: Concept, mode: "merge" | "split") => void;
  onRetire: (c: Concept) => void;
  onDeleteDraft: (c: Concept) => void;
}

/** Parents in the concept's own scheme. */
const parentsIn = (t: Taxonomy, c: Concept) => (c.broader ?? []).filter((b) => t.byName.has(b) && schemeOfConcept(b) === schemeOfConcept(c.name ?? ""));
const nodeHref = (name: string) => taxonomyHref(resourceKey(schemeOfConcept(name)), { node: resourceKey(name) });

function Back({ onBack }: { onBack: () => void }) {
  const tx = useMessages(taxonomyText);
  return (
    <div className="tx-back">
      <Button variant="ghost" size="sm" onPress={onBack}>
        <ArrowLeftIcon className="i" aria-hidden />
        {tx.detail.allConcepts}
      </Button>
    </div>
  );
}

/**
 * A concept's detail (preview `detail()`): header (icon, preferred name to click and rename, where it sits, documents,
 * notation, ⋯), a retired concept's replacement, Definition, Scope, Labels, Relations, Mappings, Recognition patterns
 * (document types), the rules that file documents here and a top concept's color. Every edit applies at once with Undo;
 * without edit rights (or retired) it reads only.
 */
export function ConceptDetail({ taxonomy: t, scheme, concept: c, access, actions }: { taxonomy: Taxonomy; scheme: ConceptScheme; concept: Concept | null; access: TaxonomyAccess; actions: ConceptActions }) {
  const tx = useMessages(taxonomyText);
  const back = <Back onBack={() => actions.onSelect("")} />;
  if (!c) {
    const empty = !conceptsOf(t, scheme.name ?? "").length;
    return (
      <div className="tx-detail">
        {back}
        <EmptyState
          icon={TagIcon}
          title={tx.common.chooseConcept}
          description={access.create ? tx.detail.pickDesc : tx.detail.pickDescReadOnly}
          compact
          actions={
            access.create && empty ? (
              <Button variant="secondary" onPress={() => actions.onNew("")}>
                <PlusIcon className="i" aria-hidden />
                {tx.scheme.newConcept}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }
  const ro = !access.update || conceptState(c) === "DEPRECATED";
  const top = !parentsIn(t, c).length;
  const docTypes = resourceKey(scheme.name) === "document-type";
  return (
    <div className="tx-detail">
      {back}
      <Head taxonomy={t} scheme={scheme} concept={c} ro={ro} access={access} actions={actions} />
      {conceptState(c) === "DEPRECATED" ? <RetiredNote taxonomy={t} concept={c} /> : null}
      <TextSec concept={c} field="definition" ro={ro} />
      <TextSec concept={c} field="scopeNote" ro={ro} />
      <LabelsSec taxonomy={t} concept={c} ro={ro} />
      <RelationsSec taxonomy={t} scheme={scheme} concept={c} ro={ro} />
      <MappingsSec concept={c} ro={ro} />
      {docTypes || c.matchPatterns?.length ? <PatternsSec concept={c} ro={ro} /> : null}
      <RulesSec taxonomy={t} concept={c.name ?? ""} />
      {!ro && top ? <ColorSec concept={c} /> : null}
    </div>
  );
}

/* ── Header: icon, preferred name (click to rename), where it sits, documents, notation, ⋯ ── */

function Head({ taxonomy: t, scheme, concept: c, ro, access, actions }: { taxonomy: Taxonomy; scheme: ConceptScheme; concept: Concept; ro: boolean; access: TaxonomyAccess; actions: ConceptActions }) {
  const tx = useMessages(taxonomyText);
  const edit = useEditConcept();
  const name = c.name ?? "";
  const look = conceptLook(t, name);
  const ps = parentsIn(t, c);
  const st = conceptState(c);
  const n = c.documentCount ?? 0;
  const vi = c.prefLabels?.find((l) => l.languageCode === "vi")?.text ?? conceptLabel(t, name);
  const Icon = conceptIcon(look.icon);
  const rename = async (raw: string) => {
    const label = cleanLabel(raw);
    if (!label || label === vi) return;
    if (nameClash(t, scheme.name ?? "", label, name)) return tx.common.nameTaken({ scheme: scheme.displayName ?? "", name: label });
    await edit(c, { prefLabels: [...(c.prefLabels ?? []).filter((l) => l.languageCode !== "vi"), { languageCode: "vi", text: label }] }, tx.detail.renamed({ name: label }));
  };
  const canAddUnder = access.create && st !== "DEPRECATED" && depthOf(t, name) < (scheme.maxDepth || 9);
  const menu =
    access.update && st !== "DEPRECATED"
      ? [
          ...(canAddUnder ? [{ id: "under", label: tx.detail.addUnder, icon: PlusIcon, onAction: () => actions.onNew(name) }] : []),
          ...(st === "DRAFT"
            ? access.remove
              ? [{ id: "delete", label: tx.detail.deleteDraft, icon: TrashIcon, danger: true, separated: true, onAction: () => actions.onDeleteDraft(c) }]
              : []
            : [
                { id: "merge", label: tx.detail.mergeInto, icon: GitCompareIcon, onAction: () => actions.onReplace(c, "merge") },
                { id: "split", label: tx.detail.split, icon: ListTreeIcon, onAction: () => actions.onReplace(c, "split") },
                { id: "retire", label: tx.detail.retire, icon: ArchiveIcon, danger: true, separated: true, onAction: () => actions.onRetire(c) },
              ]),
        ]
      : [];
  return (
    <header className="tx-head">
      {ro ? (
        <span className="item-icon item-icon--tone" style={{ "--tone": look.color } as CSSProperties} aria-hidden="true">
          <Icon className="i" />
        </span>
      ) : (
        <IconPicker
          shown={look.icon}
          color={look.color}
          value={c.icon || (ps.length ? "" : schemeIconName(scheme.name))}
          onPick={(icon) => {
            if (icon !== (c.icon ?? "")) void edit(c, { icon }, tx.detail.iconChanged);
          }}
          onReset={ps.length && c.icon ? () => void edit(c, { icon: "" }, tx.detail.usingBroaderIcon) : undefined}
        />
      )}
      <div className="tx-head__main">
        <div className="tx-head__title-row">
          {ro ? (
            <h2 className="tx-head__title" translate="no">
              {conceptLabel(t, name)}
            </h2>
          ) : (
            <EditableTitle value={vi} onCommit={rename} label={tx.detail.rename} className="tx-head__title" as="h2" maxLength={120} />
          )}
          {st === "DRAFT" ? <StatusChip label={tx.common.draft} size="sm" tone="accent" dot={false} tooltip={tx.detail.draftTip} /> : null}
          {st === "DEPRECATED" ? <StatusChip label={tx.common.retired} size="sm" dot={false} /> : null}
        </div>
        <p className="tx-head__meta">
          {ps.length ? <span translate="no">{conceptPathText(t, ps[0])}</span> : <span>{tx.detail.topConcept}</span>}
          {DOT}
          {n && isClassification(scheme) ? (
            <NextLink className="link" href={conceptHref(t, name)}>
              {plural(n, "document")}
            </NextLink>
          ) : (
            <span>{n ? plural(n, "document") : tx.detail.noDocuments}</span>
          )}
          {DOT}
          <span className="tx-notation" translate="no" title={tx.detail.notationTip}>
            {resourceKey(name)}
          </span>
        </p>
      </div>
      <div className="tx-head__acts">
        <ActionsMenu label={tx.detail.moreActions} actions={menu} />
      </div>
    </header>
  );
}

/** A retired concept: what replaced it, and that it takes effect at the next publish while pending. */
function RetiredNote({ taxonomy: t, concept: c }: { taxonomy: Taxonomy; concept: Concept }) {
  const tx = useMessages(taxonomyText);
  const by = (c.replacedBy ?? []).filter((r) => t.byName.has(r));
  return (
    <Callout
      icon={ArchiveIcon}
      description={
        <>
          {by.length ? (
            <>
              <span>{tx.detail.replacedBy}</span>{" "}
              {by.map((r, i) => (
                <span key={r}>
                  {i ? ", " : null}
                  <NextLink className="link" href={nodeHref(r)} translate="no">
                    {conceptLabel(t, r)}
                  </NextLink>
                </span>
              ))}
              .
            </>
          ) : (
            <span>{tx.detail.noReplacement}</span>
          )}
          {c.deprecationPending ? <span> {tx.detail.takesEffect}</span> : null}
        </>
      }
    />
  );
}

/* ── Definition and scope note: applied when the person leaves the field ── */

const TEXT_ROWS = { definition: 3, scopeNote: 2 } as const;

function TextSec({ concept: c, field, ro }: { concept: Concept; field: keyof typeof TEXT_ROWS; ro: boolean }) {
  const tx = useMessages(taxonomyText);
  const edit = useEditConcept();
  const t =
    field === "definition"
      ? { title: tx.common.definition, desc: tx.detail.definitionDesc, placeholder: tx.detail.definitionPlaceholder, done: tx.detail.definitionUpdated }
      : { title: tx.detail.scope, desc: tx.detail.scopeDesc, placeholder: tx.detail.scopePlaceholder, done: tx.detail.scopeUpdated };
  const saved = c[field] ?? "";
  const [v, setV] = useState(saved);
  if (ro) return <Sec title={t.title}>{saved ? <p className="tx-text" translate="no">{saved}</p> : <p className="tx-sec__empty">{tx.detail.notSet}</p>}</Sec>;
  const commit = () => {
    const next = v.trim();
    if (next !== saved) void edit(c, { [field]: next }, t.done);
  };
  return (
    <Sec title={t.title} desc={t.desc}>
      <TextField value={v} onChange={setV} maxLength={1000} aria-label={t.title}>
        <TextArea rows={TEXT_ROWS[field]} placeholder={t.placeholder} onBlur={commit} />
      </TextField>
    </Sec>
  );
}

/* ── Labels: preferred per language, alternative and hidden chips with their language ── */

function Chip({ lang, text, code = false, onRemove }: { lang?: string; text: ReactNode; code?: boolean; onRemove?: () => void }) {
  const tx = useMessages(taxonomyText);
  return (
    <span className={`tx-chip${code ? " tx-chip--code" : ""}`}>
      {lang ? (
        <span className="tx-chip__lang" translate="no">
          {lang}
        </span>
      ) : null}
      {code ? <code className="tx-chip__text">{text}</code> : <span className="tx-chip__text" translate="no">{text}</span>}
      {onRemove ? (
        <button type="button" className="tx-chip__x" aria-label={tx.detail.removeChip({ text: typeof text === "string" ? text : "" })} onClick={onRemove}>
          <XIcon className="i i-xs" aria-hidden />
        </button>
      ) : null}
    </span>
  );
}

/** A small field, optionally its language, and + (preview `adder`). Enter adds too. */
function Adder({ placeholder, withLang, onAdd, code = false }: { placeholder: string; withLang?: boolean; onAdd: (text: string, lang: string) => boolean | void; code?: boolean }) {
  const m = useMessages();
  const tx = useMessages(taxonomyText);
  const [text, setText] = useState("");
  const [lang, setLang] = useState("vi");
  const add = () => {
    if (!text.trim()) return;
    if (onAdd(text, lang) !== false) setText("");
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    add();
  };
  return (
    <span className="tx-add">
      <TextField value={text} onChange={setText} aria-label={placeholder} className="tx-add__field">
        <Input className={`tx-add__input${code ? " tx-add__input--code" : ""}`} placeholder={placeholder} spellCheck={false} maxLength={255} onKeyDown={onKeyDown} />
      </TextField>
      {withLang ? <PlainSelect label={m.language.label} className="tx-add__lang" value={lang} options={LANGS} onChange={setLang} /> : null}
      <IconButton icon={PlusIcon} tip={tx.common.add} size="sm" onPress={add} />
    </span>
  );
}

function LabelsSec({ taxonomy: t, concept: c, ro }: { taxonomy: Taxonomy; concept: Concept; ro: boolean }) {
  const tx = useMessages(taxonomyText);
  const edit = useEditConcept();
  const name = conceptLabel(t, c.name);
  const has = (lang: string, text: string) => conceptLabels(c).some((l) => l.languageCode === lang && normLabel(l.text) === normLabel(text));
  const add = (field: "prefLabels" | "altLabels" | "hiddenLabels", raw: string, lang: string) => {
    const text = cleanLabel(raw);
    if (!text) return false;
    if (has(lang, text)) {
      toast(tx.detail.alreadyLabel({ text, name }), { tone: "accent" });
      return false;
    }
    void edit(c, { [field]: [...(c[field] ?? []), { languageCode: lang, text }] }, tx.detail.added({ text }));
  };
  const remove = (field: "prefLabels" | "altLabels" | "hiddenLabels", l: ConceptLabel) =>
    void edit(c, { [field]: (c[field] ?? []).filter((x) => !(x.languageCode === l.languageCode && x.text === l.text)) }, tx.detail.removed({ text: l.text ?? "" }));
  const prefs = [...(c.prefLabels ?? [])].sort((a, b) => Number(b.languageCode === "vi") - Number(a.languageCode === "vi"));
  const none = <span className="muted">{tx.common.none}</span>;
  const row = (label: string, hint: string, body: ReactNode) => (
    <div className="tx-labels__row">
      <div className="tx-labels__kind">
        <span className="medium">{label}</span>
        <span className="tx-labels__hint">{hint}</span>
      </div>
      <div className="tx-labels__chips">{body}</div>
    </div>
  );
  const list = (field: "altLabels" | "hiddenLabels", placeholder: string) => {
    const chips = (c[field] ?? []).map((l) => <Chip key={`${l.languageCode}:${l.text}`} lang={l.languageCode} text={l.text} onRemove={ro ? undefined : () => remove(field, l)} />);
    return ro ? (chips.length ? chips : none) : [...chips, <Adder key="add" placeholder={placeholder} withLang onAdd={(text, lang) => add(field, text, lang)} />];
  };
  return (
    <Sec title={tx.detail.labels} desc={tx.detail.labelsDesc}>
      <div className="tx-labels">
        {row(
          tx.detail.preferred,
          tx.detail.preferredHint,
          <>
            {prefs.map((l) => (
              <Chip key={l.languageCode} lang={l.languageCode} text={l.text} onRemove={ro || l.languageCode === "vi" ? undefined : () => remove("prefLabels", l)} />
            ))}
            {!ro && !prefs.some((l) => l.languageCode === "en") ? <Adder placeholder={tx.detail.englishName} onAdd={(text) => add("prefLabels", text, "en")} /> : null}
          </>,
        )}
        {row(tx.detail.alternative, tx.detail.alternativeHint, list("altLabels", tx.detail.addLabel))}
        {row(tx.detail.hidden, tx.detail.hiddenHint, list("hiddenLabels", tx.detail.addHidden))}
      </div>
    </Sec>
  );
}

/* ── Relations: broader (several) and related ── */

function RelationsSec({ taxonomy: t, scheme, concept: c, ro }: { taxonomy: Taxonomy; scheme: ConceptScheme; concept: Concept; ro: boolean }) {
  const tx = useMessages(taxonomyText);
  const edit = useEditConcept();
  const name = c.name ?? "";
  const below = new Set(descendantsOf(t, name));
  const above = new Set(ancestorsOf(t, name));
  const rel = relatedOf(t, c);
  const broader = (c.broader ?? []).filter((b) => t.byName.has(b));
  const all = conceptsOf(t, scheme.name ?? "").filter((o) => o.name !== name && !below.has(o.name ?? ""));
  const opts = (list: readonly Concept[]) => list.map((o) => [o.name ?? "", conceptPathText(t, o.name ?? "")] as const);
  const broaderC = all.filter((o) => !broader.includes(o.name ?? ""));
  const relatedC = all.filter((o) => !above.has(o.name ?? "") && !rel.includes(o.name ?? ""));
  const label = (x: string) => conceptLabel(t, x);
  const chip = (x: string, onRemove?: () => void) => (
    <Chip
      key={x}
      text={
        <NextLink className="link" href={nodeHref(x)}>
          {label(x)}
        </NextLink>
      }
      onRemove={ro ? undefined : onRemove}
    />
  );
  const unrelate = (x: string) => {
    if (c.related?.includes(x)) void edit(c, { related: c.related.filter((r) => r !== x) }, tx.detail.unrelated({ name: label(x) }));
    else {
      const o = t.byName.get(x);
      if (o) void edit(o, { related: (o.related ?? []).filter((r) => r !== name) }, tx.detail.unrelated({ name: label(x) }));
    }
  };
  const pick = (placeholder: string, list: readonly Concept[], onPick: (x: string) => void) =>
    ro || !list.length ? null : <PlainSelect label={placeholder} placeholder={placeholder} className="tx-add__pick" value="" options={opts(list)} onChange={(x) => x && onPick(x)} />;
  const row = (title: string, hint: string, body: ReactNode) => (
    <div className="tx-labels__row">
      <div className="tx-labels__kind">
        <span className="medium">{title}</span>
        <span className="tx-labels__hint">{hint}</span>
      </div>
      <div className="tx-labels__chips">{body}</div>
    </div>
  );
  return (
    <Sec title={tx.detail.relations}>
      <div className="tx-labels">
        {row(
          tx.detail.broader,
          tx.detail.broaderHint,
          <>
            {broader.length ? broader.map((b) => chip(b, () => void edit(c, { broader: broader.filter((x) => x !== b) }, tx.detail.noLongerUnder({ name: label(b) })))) : <span className="muted">{tx.detail.noBroader}</span>}
            {pick(tx.detail.addBroader, broaderC, (x) => void edit(c, { broader: [...broader, x] }, tx.detail.nowAlsoUnder({ name: label(x) })))}
          </>,
        )}
        {row(
          tx.detail.related,
          tx.detail.relatedHint,
          <>
            {rel.length ? rel.map((r) => chip(r, () => unrelate(r))) : ro ? <span className="muted">{tx.common.none}</span> : null}
            {pick(tx.detail.addRelated, relatedC, (x) => void edit(c, { related: [...(c.related ?? []), x] }, tx.detail.linked({ name: label(x) })))}
          </>,
        )}
      </div>
    </Sec>
  );
}

/* ── Mappings: system · code · label · match ── */

function MappingsSec({ concept: c, ro }: { concept: Concept; ro: boolean }) {
  const tx = useMessages(taxonomyText);
  const edit = useEditConcept();
  const maps = c.mappings ?? [];
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ system: "", code: "", label: "", match: "EXACT" as ConceptMapping["match"] });
  const [err, setErr] = useState("");
  const add = () => {
    const system = cleanLabel(f.system).toLowerCase();
    const code = cleanLabel(f.code);
    const problem = !system || !code ? tx.detail.mappingNeedsCode : maps.some((m) => m.system === system && m.code === code) ? tx.detail.mappingExists : "";
    setErr(problem);
    if (problem) return;
    const label = cleanLabel(f.label);
    void edit(c, { mappings: [...maps, { system, code, match: f.match, ...(label ? { label } : {}) }] }, tx.detail.mapped({ system, code }));
    setF({ system: "", code: "", label: "", match: "EXACT" });
    setOpen(false);
  };
  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    add();
  };
  const field = (key: "system" | "code" | "label", placeholder: string, autoFocus = false) => (
    <TextField value={f[key]} onChange={(v) => setF({ ...f, [key]: v })} aria-label={placeholder} autoFocus={autoFocus}>
      <Input placeholder={placeholder} spellCheck={false} onKeyDown={onEnter} />
    </TextField>
  );
  return (
    <Sec title={tx.detail.mappings} desc={tx.detail.mappingsDesc}>
      {maps.length ? (
        <ul className="tx-maps">
          {maps.map((m, i) => (
            <li key={`${m.system}:${m.code}`} className="tx-map">
              <span className="tx-map__sys" translate="no">
                {m.system}
              </span>
              <span className="tx-map__code" translate="no">
                {m.code}
              </span>
              <span className="tx-map__label" translate="no">
                {m.label ?? ""}
              </span>
              <StatusChip label={(tx.detail.matchKind as Partial<Record<string, string>>)[m.match] ?? m.match} size="sm" dot={false} />
              {ro ? null : <IconButton icon={XIcon} tip={tx.detail.removeMapping} size="sm" onPress={() => void edit(c, { mappings: maps.filter((_, j) => j !== i) }, tx.detail.mappingRemoved)} />}
            </li>
          ))}
        </ul>
      ) : ro ? (
        <p className="tx-sec__empty">{tx.common.none}</p>
      ) : null}
      {!ro && open ? (
        <div className="tx-map-form">
          {field("system", tx.detail.system, true)}
          {field("code", tx.detail.code)}
          {field("label", tx.detail.mappingLabel)}
          <PlainSelect
            label={tx.detail.match}
            value={f.match}
            options={MATCH.map((k) => [k, tx.detail.matchKind[k]] as const)}
            onChange={(v) => setF({ ...f, match: v as ConceptMapping["match"] })}
          />
          <Button variant="ghost" size="sm" onPress={() => (setOpen(false), setErr(""))}>
            {tx.common.cancel}
          </Button>
          <Button variant="secondary" size="sm" onPress={add}>
            {tx.common.add}
          </Button>
          {err ? (
            <div className="field-error" role="alert">
              {err}
            </div>
          ) : null}
        </div>
      ) : null}
      {!ro && !open ? (
        <Button variant="ghost" size="sm" onPress={() => setOpen(true)}>
          <PlusIcon className="i" aria-hidden />
          {tx.detail.addMapping}
        </Button>
      ) : null}
    </Sec>
  );
}

/* ── Recognition patterns (document types): regular expressions over the title and number ── */

function PatternsSec({ concept: c, ro }: { concept: Concept; ro: boolean }) {
  const tx = useMessages(taxonomyText);
  const edit = useEditConcept();
  const pats = c.matchPatterns ?? [];
  const [err, setErr] = useState("");
  const add = (raw: string) => {
    const v = raw.trim();
    let ok = true;
    try {
      new RegExp(v, "iu");
    } catch {
      ok = false;
    }
    const problem = !ok ? tx.detail.patternInvalid : pats.includes(v) ? tx.detail.patternExists : "";
    setErr(problem);
    if (problem) return false;
    void edit(c, { matchPatterns: [...pats, v] }, tx.detail.patternAdded({ pattern: v }));
  };
  return (
    <Sec title={tx.detail.patterns} desc={tx.detail.patternsDesc}>
      <div className="tx-labels__chips">
        {pats.map((p, i) => (
          <Chip key={p} code text={p} onRemove={ro ? undefined : () => void edit(c, { matchPatterns: pats.filter((_, j) => j !== i) }, tx.detail.patternRemoved)} />
        ))}
        {!pats.length && ro ? <span className="muted">{tx.common.none}</span> : null}
        {!ro && pats.length < MAX_PATTERNS ? <Adder code placeholder={tx.detail.patternPlaceholder} onAdd={add} /> : null}
      </div>
      {err ? (
        <div className="field-error" role="alert">
          {err}
        </div>
      ) : null}
    </Sec>
  );
}

/* ── Rules that file documents here (read-only: they belong to collections and sources) ── */

function RulesSec({ taxonomy: t, concept }: { taxonomy: Taxonomy; concept: string }) {
  const tx = useMessages(taxonomyText);
  const rules = useConceptRules(concept).data ?? [];
  const when = useRuleWhen(t, rules);
  if (!rules.length) return null;
  return (
    <Sec title={tx.detail.rules} desc={tx.detail.rulesDesc}>
      <ul className="tx-rulexs">
        {rules.map((r) => (
          <li key={r.name} className="tx-rulex">
            <span className="tx-rulex__eff">{r.effect === "IMPLIES" ? tx.common.always : tx.common.moreLikely}</span>
            <span>{when(r)}</span>
            {r.effect === "PRIOR" && r.weight != null ? <span className="muted">{`· ${fmtNum(Math.round(r.weight * 100))}%`}</span> : null}
          </li>
        ))}
      </ul>
    </Sec>
  );
}

/* ── A top concept's color (display only; narrower concepts inherit it) ── */

function ColorSec({ concept: c }: { concept: Concept }) {
  const tx = useMessages(taxonomyText);
  const edit = useEditConcept();
  return (
    <Sec title={tx.detail.color} desc={tx.detail.colorDesc}>
      <ColorPicker
        value={c.color ?? ""}
        onChange={(color) => {
          if (color !== (c.color ?? "").toLowerCase()) void edit(c, { color }, tx.detail.colorChanged);
        }}
      />
    </Sec>
  );
}
