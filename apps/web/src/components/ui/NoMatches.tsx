"use client";

import { Button } from "@heroui/react";

import { uiText } from "@/i18n/messages/ui";
import { useMessages } from "@/lib/i18n";

import { EmptyState } from "./EmptyState";
import { SearchIcon } from "./icons";

export interface NoMatchesProps {
  /** What was filtered, as shown in the active language: the caller's catalog noun, plural in English ("documents"). */
  what?: string;
  /** Clears the search and filters; omit to hide the button. */
  onClear?: () => void;
}

/** Empty result of a filtered collection (preview `noMatches()`): "No {what} match" + Clear filters. */
export function NoMatches({ what, onClear }: NoMatchesProps) {
  const t = useMessages(uiText);
  return (
    <EmptyState
      icon={SearchIcon}
      title={t.noMatches.title({ what: what ?? t.noMatches.what })}
      description={t.noMatches.description}
      boxed
      compact
      actions={
        onClear ? (
          <Button variant="tertiary" onPress={onClear}>
            {t.noMatches.clearFilters}
          </Button>
        ) : undefined
      }
    />
  );
}
