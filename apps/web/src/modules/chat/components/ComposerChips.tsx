"use client";

import { Description, Dropdown, Header, Label, Spinner, type Selection } from "@heroui/react";
import clsx from "clsx";
import { ChevronDown, X, type LucideIcon } from "lucide-react";

import { chatText } from "@/i18n/messages/chat";
import { useMessages } from "@/lib/i18n";

/**
 * The chips in a job's composer bar (contract §H): what the job is set to, said in a few quiet words beside the Add
 * button, never a panel. A `ValueChip` is a choice that can be taken away (the report type, the sample layout); a
 * `PickChip` opens its own tiny picker in place (Practice's format, count, difficulty, minutes). Both are tertiary:
 * the bar's one primary stays the one solid shape.
 */

interface ValueChipProps {
  icon?: LucideIcon;
  /** What the chip says; `prefix` is the quiet word before it ("Layout:"). */
  prefix?: string;
  label: string;
  /** Still arriving (a sample being read): a spinner instead of the icon, nothing to remove yet. */
  busy?: boolean;
  /** The × and its accessible name; none while busy. */
  onRemove?: () => void;
  removeLabel?: string;
  /** More on the choice, for a hover or a long press. */
  title?: string;
  className?: string;
}

export function ValueChip({ icon: Icon, prefix, label, busy, onRemove, removeLabel, title, className }: ValueChipProps) {
  return (
    <span className={clsx("cm-chip", busy && "is-busy", className)} role="group" aria-label={[prefix, label].filter(Boolean).join(" ")} title={title}>
      {busy ? <Spinner size="sm" /> : Icon ? <Icon className="i i-sm cm-chip__icon" aria-hidden /> : null}
      {prefix ? <span className="cm-chip__prefix">{prefix}</span> : null}
      <span className="cm-chip__label truncate" translate="no">
        {label}
      </span>
      {onRemove && !busy ? (
        <button type="button" className="cm-chip__x" aria-label={removeLabel} onClick={onRemove}>
          <X className="i i-xs" aria-hidden />
        </button>
      ) : null}
    </span>
  );
}

export interface PickOption<V extends string> {
  value: V;
  label: string;
  /** One line on what the choice means, under its label in the picker. */
  note?: string;
}

interface PickChipProps<V extends string> {
  /** The choice's name: the picker's heading and part of the chip's accessible name. */
  label: string;
  icon?: LucideIcon;
  value: V;
  options: readonly PickOption<V>[];
  onChange: (value: V) => void;
}

/** A chip that is also its picker: press it, choose, done. The chip says the current choice. */
export function PickChip<V extends string>({ label, icon: Icon, value, options, onChange }: PickChipProps<V>) {
  const t = useMessages(chatText).compose;
  const current = options.find((o) => o.value === value)?.label ?? value;
  const select = (keys: Selection) => {
    if (keys === "all") return;
    const next = [...keys][0];
    if (next != null && next !== value) onChange(String(next) as V);
  };
  return (
    <Dropdown>
      <Dropdown.Trigger className="cm-chip cm-chip--pick" aria-label={t.pickLabel({ name: label, value: current })}>
        {Icon ? <Icon className="i i-sm cm-chip__icon" aria-hidden /> : null}
        <span className="cm-chip__label truncate">{current}</span>
        <ChevronDown className="i i-xs cm-chip__caret" aria-hidden />
      </Dropdown.Trigger>
      <Dropdown.Popover placement="bottom start" className="cm-pick">
        <Dropdown.Menu aria-label={label} selectionMode="single" selectedKeys={[value]} disallowEmptySelection onSelectionChange={select}>
          <Dropdown.Section>
            <Header>{label}</Header>
            {options.map((o) => (
              <Dropdown.Item key={o.value} id={o.value} textValue={o.label}>
                <Label>{o.label}</Label>
                {o.note ? <Description>{o.note}</Description> : null}
                <Dropdown.ItemIndicator />
              </Dropdown.Item>
            ))}
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** The example sentences of the chosen template, under the text: pressing one fills the box with it (never sends). */
export function ExampleChips({ examples, onPick }: { examples: readonly string[]; onPick: (text: string) => void }) {
  const t = useMessages(chatText).compose;
  if (!examples.length) return null;
  return (
    <ul className="cm-examples" aria-label={t.examples}>
      {examples.map((x, i) => (
        <li key={i}>
          <button type="button" className="cm-example" onClick={() => onPick(x)}>
            <span className="cm-example__try">{t.tryPrefix}</span>{" "}
            <span className="cm-example__text">{x}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
