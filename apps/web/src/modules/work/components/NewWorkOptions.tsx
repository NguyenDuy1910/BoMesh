"use client";

import { Button, Input, TextField } from "@heroui/react";
import { Check, Plus } from "lucide-react";
import { useState } from "react";

import { Callout, ChoiceGroup, Segmented, SwitchRow } from "@/components/ui";
import { workText } from "@/i18n/messages/work";
import { useMessages } from "@/lib/i18n";

import type { WorkKind } from "../kinds";
import { criteriaFor, DRAFT_TYPES, LENGTHS, suggestionsFor, TONES, type DraftType, type Length, type Tone, type WorkOptions } from "../model";

interface Props {
  kind: WorkKind;
  opts: WorkOptions;
  onChange: (patch: Partial<WorkOptions>) => void;
  staffQuiz: boolean;
  /** The chosen space's type: a review's criteria follow it until the person picks their own. */
  spaceType?: string;
}

/** Kind-specific options in the new-work flow (preview `kind.options(f, ctx)`). */
export function NewWorkOptions({ kind, opts, onChange, staffQuiz, spaceType }: Props) {
  const t = useMessages(workText).options;
  if (kind === "EVIDENCE_REVIEW") return <ReviewOptions opts={opts} onChange={onChange} spaceType={spaceType} />;
  if (kind === "DRAFT") return <DraftOptions opts={opts} onChange={onChange} />;
  if (kind === "STUDY_GUIDE")
    return (
      <>
        <div className="field">
          <span className="label">{t.depth}</span>
          <Segmented
            label={t.depth}
            value={opts.depth ?? "full"}
            options={[
              { value: "quick", label: t.quick },
              { value: "full", label: t.full },
            ]}
            onChange={(depth) => onChange({ depth })}
          />
          <div className="description">{opts.depth === "quick" ? t.quickHelp : t.fullHelp}</div>
        </div>
        <div className="field">
          <SwitchRow
            title={t.checkTitle}
            description={t.checkHelp}
            isSelected={opts.check !== false}
            onChange={(check) => onChange({ check })}
          />
        </div>
      </>
    );
  return (
    <>
      <div className="field">
        <span className="label">{t.count}</span>
        <Segmented
          label={t.count}
          value={String(opts.count ?? (staffQuiz ? 8 : 5))}
          options={["5", "8", "10"].map((v) => ({ value: v, label: v }))}
          onChange={(v) => onChange({ count: Number(v) })}
        />
      </div>
      <div className="field">
        <span className="label">{t.difficulty}</span>
        <Segmented
          label={t.difficulty}
          value={opts.mix ?? "balanced"}
          options={[
            { value: "easy", label: t.easy },
            { value: "balanced", label: t.balanced },
            { value: "hard", label: t.hard },
          ]}
          onChange={(mix) => onChange({ mix })}
        />
      </div>
      <div className="field">
        <span className="label">{t.questionType}</span>
        <div className="t-sm">{t.questionTypeValue}</div>
      </div>
      <div className="field">
        {staffQuiz ? (
          <Callout tone="accent" title={t.staffTitle} description={t.staffText} />
        ) : (
          <Callout title={t.practiceTitle} description={t.practiceText} />
        )}
      </div>
    </>
  );
}

function ReviewOptions({ opts, onChange, spaceType }: { opts: WorkOptions; onChange: (patch: Partial<WorkOptions>) => void; spaceType?: string }) {
  const t = useMessages(workText).options;
  const [draft, setDraft] = useState("");
  const criteria = opts.criteria ?? criteriaFor(spaceType);
  const all = [...new Set([...criteriaFor(spaceType), ...suggestionsFor(spaceType), ...criteria])];
  const toggle = (label: string) => onChange({ criteria: criteria.includes(label) ? criteria.filter((c) => c !== label) : [...criteria, label] });
  const add = () => {
    const label = draft.trim();
    if (!label) return;
    if (!criteria.some((c) => c.toLowerCase() === label.toLowerCase())) onChange({ criteria: [...criteria, label] });
    setDraft("");
  };
  return (
    <div className="field">
      <span className="label" id="rv-opt-label">
        {t.compareOn}
      </span>
      <div className="description">{t.compareHelp}</div>
      <div className="rv-chips" role="group" aria-labelledby="rv-opt-label">
        {all.map((label) => {
          const on = criteria.includes(label);
          return (
            <button key={label} type="button" className="rv-chip" aria-pressed={on} onClick={() => toggle(label)}>
              {on ? <Check className="i i-sm" aria-hidden /> : <Plus className="i i-sm" aria-hidden />}
              {label}
            </button>
          );
        })}
      </div>
      <div className="row gap-8 mt-8">
        <TextField aria-label={t.ownCriterion} value={draft} onChange={setDraft} className="grow">
          <Input
            placeholder={t.ownCriterionPlaceholder}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
        </TextField>
        <Button size="sm" onPress={add}>
          {t.add}
        </Button>
      </div>
    </div>
  );
}

function DraftOptions({ opts, onChange }: { opts: WorkOptions; onChange: (patch: Partial<WorkOptions>) => void }) {
  const t = useMessages(workText);
  return (
    <div className="stack gap-16">
      <div className="field">
        <span className="label">{t.options.writing}</span>
        <ChoiceGroup
          label={t.options.writing}
          value={opts.type ?? "email"}
          options={DRAFT_TYPES.map((value) => ({ value, title: t.draftTypes[value].label, description: t.draftTypes[value].desc }))}
          onChange={(type: DraftType) => onChange({ type })}
        />
      </div>
      <div className="dr-optrow">
        <div className="field">
          <span className="label">{t.options.tone}</span>
          <Segmented label={t.options.tone} value={opts.tone ?? "formal"} options={TONES.map((value) => ({ value, label: t.tones[value] }))} onChange={(tone: Tone) => onChange({ tone })} />
        </div>
        <div className="field">
          <span className="label">{t.options.length}</span>
          <Segmented label={t.options.length} value={opts.length ?? "medium"} options={LENGTHS.map((value) => ({ value, label: t.lengths[value] }))} onChange={(length: Length) => onChange({ length })} />
        </div>
      </div>
    </div>
  );
}
