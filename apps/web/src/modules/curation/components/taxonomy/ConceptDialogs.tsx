"use client";

import { Button, Checkbox, Description, FieldError, Input, Label, TextArea, TextField } from "@heroui/react";
import { useState, type KeyboardEvent } from "react";

import { AlertCircleIcon, GitCompareIcon, ListTreeIcon, PlusIcon, TagIcon } from "@/components/ui/icons";
import { taxonomyText } from "@/i18n/messages/taxonomy";
import { useMessages } from "@/lib/i18n";
import type { Concept, ConceptScheme } from "@/modules/knowledge/api";
import { KnowledgeModal } from "@/modules/knowledge/components/KnowledgeModal";
import { conceptLabel, conceptLabels, conceptPathText, conceptsOf, descendantsOf, normLabel, schemeLabel, schemeOfConcept, type Taxonomy } from "@/modules/knowledge/taxonomy";

import { cleanLabel, depthOf, nameClash } from "../../governance";
import { PlainSelect } from "../parts";

/** Concepts a new or accepted concept may sit under: those of the scheme that leave room for one more level. */
export const parentOptions = (t: Taxonomy, scheme: ConceptScheme) =>
  conceptsOf(t, scheme.name ?? "")
    .filter((c) => depthOf(t, c.name ?? "") < (scheme.maxDepth || 9))
    .map((c) => [c.name ?? "", conceptPathText(t, c.name ?? "")] as const);

/** What New concept and Accept the proposal create: a name, where it sits, a definition. */
export interface ConceptDraft {
  name: string;
  broader: string;
  definition: string;
}

/**
 * New concept (preview `M['tx-new']`) and Accept the proposal (`M['tx-accept']`): name, Under, Definition; a name the
 * scheme already has stays open with why. `onSubmit` creates the draft (the dialog closes once it resolves true).
 */
export function ConceptDraftDialog({
  taxonomy,
  scheme,
  initial,
  title,
  description,
  submitLabel,
  icon = PlusIcon,
  onSubmit,
  onClose,
}: {
  taxonomy: Taxonomy;
  scheme: ConceptScheme;
  initial: ConceptDraft;
  title: string;
  description: string;
  submitLabel: string;
  icon?: typeof PlusIcon;
  onSubmit: (draft: ConceptDraft) => Promise<boolean>;
  onClose: () => void;
}) {
  const tx = useMessages(taxonomyText);
  const [f, setF] = useState(initial);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = cleanLabel(f.name);
  const clash = name ? nameClash(taxonomy, scheme.name ?? "", name) : undefined;
  const err = !tried ? "" : !name ? tx.dialogs.enterName : clash ? tx.common.nameTaken({ scheme: schemeLabel(scheme), name }) : "";
  const submit = async () => {
    setTried(true);
    if (!name || clash) return;
    setBusy(true);
    const done = await onSubmit({ name, broader: f.broader, definition: f.definition.trim() });
    setBusy(false);
    if (done) onClose();
  };
  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    void submit();
  };
  const Icon = icon;
  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      guard={busy}
      size="sm"
      icon={icon}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={busy}>
            {tx.common.cancel}
          </Button>
          <Button variant="primary" onPress={() => void submit()} isPending={busy}>
            {busy ? null : <Icon className="i" aria-hidden />}
            {submitLabel}
          </Button>
        </>
      }
    >
      <TextField className="field" value={f.name} onChange={(name) => setF({ ...f, name })} isRequired isInvalid={!!err} isDisabled={busy} maxLength={120} autoFocus>
        <Label>{tx.dialogs.name}</Label>
        <Input onKeyDown={onEnter} />
        <FieldError>{err}</FieldError>
      </TextField>
      <div className="field">
        <span className="label">{tx.dialogs.under}</span>
        <PlainSelect
          label={tx.dialogs.under}
          value={f.broader}
          options={[["", tx.dialogs.noParent] as const, ...parentOptions(taxonomy, scheme)]}
          onChange={(broader) => setF({ ...f, broader })}
        />
      </div>
      <TextField className="field" value={f.definition} onChange={(definition) => setF({ ...f, definition })} isDisabled={busy} maxLength={1000}>
        <Label>
          {tx.common.definition} <span className="label__opt">{tx.dialogs.optional}</span>
        </Label>
        <TextArea rows={2} />
        <Description>{tx.dialogs.definitionHint}</Description>
      </TextField>
    </KnowledgeModal>
  );
}

/**
 * Merge into one concept, or split into several (preview `M['tx-replace']`): the concept is retired and replaced; its
 * documents follow when the scheme is published. Merge can keep its name as an alternative label of the target.
 */
export function ReplaceDialog({
  taxonomy,
  concept: c,
  mode,
  onConfirm,
  onClose,
}: {
  taxonomy: Taxonomy;
  concept: Concept;
  mode: "merge" | "split";
  onConfirm: (targets: string[], keepName: boolean) => void;
  onClose: () => void;
}) {
  const tx = useMessages(taxonomyText);
  const [into, setInto] = useState("");
  const [picks, setPicks] = useState<string[]>([]);
  const [keep, setKeep] = useState(true);
  const [err, setErr] = useState("");
  const name = c.name ?? "";
  const label = conceptLabel(taxonomy, name);
  const below = new Set(descendantsOf(taxonomy, name));
  const cands = conceptsOf(taxonomy, schemeOfConcept(name)).filter((o) => o.name !== name && !below.has(o.name ?? ""));
  const merge = mode === "merge";
  const go = () => {
    const targets = merge ? [into].filter(Boolean) : picks;
    const problem = merge ? (targets.length ? "" : tx.dialogs.pickMergeTarget) : targets.length < 2 ? tx.dialogs.pickTwo : "";
    setErr(problem);
    if (problem) return;
    onConfirm(targets, merge && keep);
    onClose();
  };
  const error = err ? (
    <div className="field-error" role="alert">
      <AlertCircleIcon className="i" aria-hidden />
      <span>{err}</span>
    </div>
  ) : null;
  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      size="md"
      icon={merge ? GitCompareIcon : ListTreeIcon}
      title={merge ? tx.dialogs.mergeTitle({ name: label }) : tx.dialogs.splitTitle({ name: label })}
      description={merge ? tx.dialogs.mergeDesc : tx.dialogs.splitDesc}
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            {tx.common.cancel}
          </Button>
          <Button variant="primary" onPress={go}>
            {merge ? tx.dialogs.merge : tx.dialogs.split}
          </Button>
        </>
      }
    >
      <div className="stack gap-12">
        {merge ? (
          <>
            <div className="field">
              <span className="label">{tx.dialogs.mergeInto}</span>
              <PlainSelect
                label={tx.dialogs.mergeInto}
                placeholder={tx.common.chooseConcept}
                value={into}
                options={cands.map((o) => [o.name ?? "", conceptPathText(taxonomy, o.name ?? "")] as const)}
                onChange={(v) => (setInto(v), setErr(""))}
              />
              {error}
            </div>
            <Checkbox isSelected={keep} onChange={setKeep}>
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                {tx.dialogs.keepName}
              </Checkbox.Content>
            </Checkbox>
          </>
        ) : (
          <div className="field">
            <span className="label">{tx.dialogs.splitInto}</span>
            <ul className="tx-picklist" aria-label={tx.dialogs.splitInto}>
              {cands.map((o) => {
                const on = picks.includes(o.name ?? "");
                return (
                  <li key={o.name}>
                    <Checkbox isSelected={on} onChange={() => (setPicks((p) => (on ? p.filter((x) => x !== o.name) : [...p, o.name ?? ""])), setErr(""))}>
                      <Checkbox.Content>
                        <Checkbox.Control>
                          <Checkbox.Indicator />
                        </Checkbox.Control>
                        <span translate="no">{conceptPathText(taxonomy, o.name ?? "")}</span>
                      </Checkbox.Content>
                    </Checkbox>
                  </li>
                );
              })}
            </ul>
            {error}
            <p className="description">{tx.dialogs.splitHint}</p>
          </div>
        )}
      </div>
    </KnowledgeModal>
  );
}

/** Move a label to another concept of the scheme (preview `M['tx-move-label']`): the ones without that label already. */
export function MoveLabelDialog({
  taxonomy,
  concept,
  text,
  onMove,
  onClose,
}: {
  taxonomy: Taxonomy;
  concept: string;
  text: string;
  onMove: (to: Concept) => void;
  onClose: () => void;
}) {
  const tx = useMessages(taxonomyText);
  const [to, setTo] = useState("");
  const [err, setErr] = useState("");
  const k = normLabel(text);
  const cands = conceptsOf(taxonomy, schemeOfConcept(concept)).filter((o) => o.name !== concept && !conceptLabels(o).some((l) => normLabel(l.text) === k));
  const go = () => {
    const target = cands.find((o) => o.name === to);
    if (!target) {
      setErr(tx.dialogs.pickOne);
      return;
    }
    onMove(target);
    onClose();
  };
  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      size="sm"
      icon={TagIcon}
      title={tx.dialogs.moveTitle({ text })}
      description={
        <>
          <span>{tx.dialogs.from}</span> <span translate="no">{conceptLabel(taxonomy, concept)}</span>
        </>
      }
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            {tx.common.cancel}
          </Button>
          <Button variant="primary" onPress={go}>
            {tx.dialogs.moveLabel}
          </Button>
        </>
      }
    >
      <div className="field">
        <span className="label">{tx.dialogs.moveTo}</span>
        <PlainSelect
          label={tx.dialogs.moveTo}
          placeholder={tx.common.chooseConcept}
          value={to}
          options={cands.map((o) => [o.name ?? "", conceptPathText(taxonomy, o.name ?? "")] as const)}
          onChange={(v) => (setTo(v), setErr(""))}
        />
        {err ? <div className="field-error">{err}</div> : null}
      </div>
    </KnowledgeModal>
  );
}
