"use client";

import { uiText } from "@/i18n/messages/ui";
import { useMessages } from "@/lib/i18n";

import { CheckIcon, MinusIcon } from "./icons";

/**
 * Yes/no cell of a comparison table (preview `tick()`): a soft green check disc or a quiet dash — never an empty
 * cell — with the answer spoken to screen readers.
 */
export function Tick({ on, yes, no }: { on: boolean; yes?: string; no?: string }) {
  const t = useMessages(uiText);
  const Icon = on ? CheckIcon : MinusIcon;
  return (
    <>
      <span className={on ? "tick tick--on" : "tick tick--off"} aria-hidden>
        <Icon className="i" />
      </span>
      <span className="sr-only">{on ? (yes ?? t.tick.yes) : (no ?? t.tick.no)}</span>
    </>
  );
}
