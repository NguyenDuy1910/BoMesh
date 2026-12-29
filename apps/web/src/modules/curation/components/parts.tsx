"use client";

import { buttonVariants, Label, ListBox, Select } from "@heroui/react";
import NextLink from "next/link";
import type { ReactNode } from "react";

import { PreviewChip } from "@/components/ui";
import type { IconComponent } from "@/components/ui/icons";
import { useLazyOptions } from "@/components/ui/useLazyOptions";
import { curationText } from "@/i18n/messages/curation";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useSource } from "@/modules/knowledge/queries";

/** The section header's *Demo data* chip in demo workspaces. */
export function DemoChip() {
  const { workspace } = useWorkspace();
  const t = useMessages(curationText).common;
  return workspace.demo ? <PreviewChip label={t.demoData} tooltip={t.demoDataTip} /> : null;
}

/** A source's display name ("Source sync" while unknown). */
export function SourceName({ source }: { source: string | undefined }) {
  const src = useSource(source);
  const t = useMessages(curationText).common;
  return <>{src.data?.displayName || t.sourceSync}</>;
}

/** A field's one status tag (`cur-tag`, preview `fieldTag`): Edited once the reviewer changed it, else Suggestion for
 *  the assistant's value, with its confidence when there is one. */
export function FieldTag({ edited, suggested, value }: { edited?: boolean; suggested?: boolean; value?: number | null }) {
  const t = useMessages(curationText).fieldTag;
  if (edited) return <span className="cur-tag cur-tag--edited">{t.edited}</span>;
  if (value != null) {
    return (
      <span className="cur-tag cur-tag--ai" title={t.confidence}>
        {t.suggestionAt(Math.round(value * 100))}
      </span>
    );
  }
  return suggested ? <span className="cur-tag cur-tag--ai">{t.suggestion}</span> : null;
}

/** A link styled as a button (navigation, not an action). */
export function LinkButton({
  href,
  children,
  icon: Icon,
  variant = "ghost",
  size = "sm",
}: {
  href: string;
  children: ReactNode;
  icon?: IconComponent;
  variant?: "primary" | "secondary" | "tertiary" | "ghost";
  size?: "sm" | "md";
}) {
  return (
    <NextLink href={href} className={buttonVariants({ variant, size })}>
      {Icon ? <Icon className="i" aria-hidden /> : null}
      {children}
    </NextLink>
  );
}

/**
 * Compact select with an accessible (visually hidden) label. Closed, it builds only the chosen option (what the
 * trigger shows): a list of hundreds of concepts would otherwise be built on every render of the page around it.
 */
export function PlainSelect({
  label,
  value,
  options,
  onChange,
  className,
  placeholder,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  onChange: (value: string) => void;
  className?: string;
  placeholder?: string;
}) {
  const [shown, onOpenChange] = useLazyOptions(options, ([key]) => key === value);
  return (
    <Select aria-label={label} value={value || null} onChange={(v) => onChange(v == null ? "" : String(v))} onOpenChange={onOpenChange} className={className} placeholder={placeholder}>
      <Label className="sr-only">{label}</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {shown.map(([key, text]) => (
            <ListBox.Item key={key} id={key} textValue={text}>
              {text}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
