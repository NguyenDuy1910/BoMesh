"use client";

import clsx from "clsx";

import { uiText } from "@/i18n/messages/ui";
import { useMessages } from "@/lib/i18n";

export interface ProgressBarProps {
  /** 0–100. */
  value: number;
  tone?: "accent" | "success" | "warning" | "danger";
  /** Accessible name. */
  label?: string;
}

/** Thin progress bar (preview `progress()`, HeroUI ProgressBar visuals); empty at 0. */
export function ProgressBar({ value, tone, label }: ProgressBarProps) {
  const t = useMessages(uiText);
  return (
    <div
      className={clsx("progress-bar", tone && `progress-bar--${tone}`)}
      role="progressbar"
      aria-label={label ?? t.progress}
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span className="progress-bar__fill" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}
