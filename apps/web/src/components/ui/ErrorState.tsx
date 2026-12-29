"use client";

import { Button } from "@heroui/react";
import { useState, type ReactNode } from "react";

import { uiText } from "@/i18n/messages/ui";
import { describeError } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";

import { EmptyState } from "./EmptyState";
import { AlertCircleIcon, RetryIcon } from "./icons";

export interface ErrorStateProps {
  /** The failure: its sentence and whether trying again can help come from the error catalog (`lib/errors.ts`). */
  error?: unknown;
  /** Retry handler (e.g. react-query `refetch`); the button shows progress while a returned promise runs. */
  onRetry?: () => unknown;
  title?: ReactNode;
  description?: ReactNode;
  /** Another way forward beside (or instead of) trying again, e.g. a link elsewhere. */
  actions?: ReactNode;
  /** Card surface around the state (default true, as in the preview). */
  boxed?: boolean;
  compact?: boolean;
}

/** Load failure (preview `errorState()`): danger icon tile, plain copy, and "Try again" when trying again can help. */
export function ErrorState({ error, onRetry, title, description, actions, boxed = true, compact }: ErrorStateProps) {
  const t = useMessages(uiText);
  const [retrying, setRetrying] = useState(false);
  const described = error == null ? null : describeError(error, { load: true });
  const detail = description ?? described?.message ?? t.error.description;
  // Without access or with nothing there, the same request answers the same: no "Try again".
  const retryable = !described || described.action === "retry" || described.action === "reload";
  const retry = async () => {
    setRetrying(true);
    try {
      await onRetry?.();
    } finally {
      setRetrying(false);
    }
  };
  return (
    <EmptyState
      icon={AlertCircleIcon}
      tone="danger"
      title={title === undefined ? t.error.title : title}
      description={detail}
      boxed={boxed}
      compact={compact}
      actions={
        (onRetry && retryable) || actions ? (
          <>
            {onRetry && retryable ? (
              <Button variant="tertiary" isPending={retrying} onPress={retry}>
                <RetryIcon aria-hidden />
                {described?.action === "reload" ? t.error.reload : t.error.retry}
              </Button>
            ) : null}
            {actions}
          </>
        ) : undefined
      }
    />
  );
}
