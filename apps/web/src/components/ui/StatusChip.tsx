"use client";

import { Chip } from "@heroui/react";
import clsx from "clsx";

import { uiText } from "@/i18n/messages/ui";
import { textOf, useMessages } from "@/lib/i18n";

import type { IconComponent } from "./icons";
import { Tip } from "./Tip";

type UiText = (typeof uiText)["vi"];

/** Semantic tone shared by chips, alerts, avatars, icon tiles and toasts. */
export type Tone = "default" | "accent" | "success" | "warning" | "danger";
/** Chip variant: `soft` (tinted, default), `primary` (solid), `tertiary` (text only, quiet), `outline`. */
export type ChipVariant = "soft" | "primary" | "tertiary" | "outline";

/** `[tone, variant?, live?]` — preview STATUS tuple; the label is the same key in `uiText.status`. */
type StatusEntry = readonly [Tone, ChipVariant?, 1?];

/**
 * Status vocabulary — one place, plain language (preview `STATUS` in ui.js; labels in `uiText.status`).
 * Healthy steady states are quiet (tertiary); action-required states are soft + dot;
 * in-flight states pulse (`live`).
 */
export const STATUS = {
  doc: { ready: ["success", "tertiary"], processing: ["accent", "soft", 1], pending: ["default"], failed: ["danger"], outdated: ["warning"], unsupported: ["default"] },
  source: { healthy: ["success", "tertiary"], syncing: ["accent", "soft", 1], failed: ["danger"], reconnect: ["danger"], paused: ["default"] },
  account: { connected: ["success", "tertiary"], expired: ["danger"], error: ["warning"], disabled: ["default"] },
  run: { queued: ["accent", "soft", 1], running: ["accent", "soft", 1], completed: ["success", "tertiary"], partial: ["warning"], failed: ["danger"], cancelled: ["default"] },
  member: { active: ["success", "tertiary"], suspended: ["danger"], invited: ["accent"] },
  request: { pending: ["warning"], approved: ["success"], denied: ["default"] },
  outcome: { success: ["success", "tertiary"], failure: ["danger"] },
  ws: { active: ["success", "tertiary"], suspended: ["danger"], new: ["accent"] },
  service: { operational: ["success", "tertiary"], degraded: ["warning"], down: ["danger"] },
  connector: { builtin: ["default"], enabled: ["success", "tertiary"], disabled: ["default"], unavailable: ["default"] },
} as const satisfies { readonly [K in keyof UiText["status"]]: { readonly [V in keyof UiText["status"][K]]: StatusEntry } };

export type StatusKind = keyof typeof STATUS;
/** Known values of one status kind, e.g. `StatusValue<"run">` = `"queued" | "running" | …`. */
export type StatusValue<K extends StatusKind> = keyof (typeof STATUS)[K];

interface ChipLookProps {
  size?: "sm" | "md" | "lg";
  /** Tooltip explaining the state or the next step. */
  tooltip?: string;
  className?: string;
}

/** Status from the shared vocabulary: `<StatusChip kind="run" value={run.state} />`. Unknown values render a neutral chip. */
export interface StatusChipVocabularyProps extends ChipLookProps {
  kind: StatusKind;
  value: string | null | undefined;
}

/** Ad-hoc chip with the same anatomy (domain vocabularies such as lifecycle or trust). */
export interface StatusChipCustomProps extends ChipLookProps {
  kind?: undefined;
  label: string;
  tone?: Tone;
  variant?: ChipVariant;
  /** Leading status dot (default true unless `icon` is set). */
  dot?: boolean;
  /** Pulsing dot for in-flight states. */
  live?: boolean;
  /** Leading icon instead of the dot. */
  icon?: IconComponent;
}

export type StatusChipProps = StatusChipVocabularyProps | StatusChipCustomProps;

/** Looks up a status tuple; `undefined` for unknown values. */
export function statusOf(kind: StatusKind, value: string | null | undefined): { tone: Tone; label: string; variant: ChipVariant; live: boolean } | undefined {
  return lookup(textOf(uiText), kind, value);
}

function lookup(t: UiText, kind: StatusKind, value: string | null | undefined): { tone: Tone; label: string; variant: ChipVariant; live: boolean } | undefined {
  const entry = value ? (STATUS[kind] as Record<string, StatusEntry>)[value] : undefined;
  if (!entry || !value) return undefined;
  return { tone: entry[0], label: (t.status[kind] as Record<string, string>)[value], variant: entry[1] ?? "soft", live: entry[2] === 1 };
}

/**
 * Status chip (preview `status(kind, value)` / `chip()`): label + dot or icon, never color alone.
 * Built on HeroUI Chip; `outline` and the dot/live marks are product additions.
 */
export function StatusChip(props: StatusChipProps) {
  const t = useMessages(uiText);
  let look: { tone: Tone; label: string; variant: ChipVariant; live: boolean; dot: boolean; icon?: IconComponent };
  if (props.kind !== undefined) {
    const found = lookup(t, props.kind, props.value);
    look = found ? { ...found, dot: true } : { tone: "default", label: String(props.value || "—"), variant: "soft", live: false, dot: false };
  } else {
    look = { tone: props.tone ?? "default", label: props.label, variant: props.variant ?? "soft", live: !!props.live, dot: props.dot ?? !props.icon, icon: props.icon };
  }
  const Icon = look.icon;
  const chip = (
    <Chip
      color={look.tone}
      variant={look.variant === "outline" ? "tertiary" : look.variant}
      size={props.size}
      className={clsx(look.variant === "outline" && "chip--outline", look.live && "chip--live", props.className)}
    >
      {Icon ? <Icon aria-hidden /> : look.dot ? <span className="chip__dot" aria-hidden /> : null}
      {look.label}
    </Chip>
  );
  return props.tooltip ? <Tip content={props.tooltip}>{chip}</Tip> : chip;
}
