"use client";

import { Button, Checkbox } from "@heroui/react";
import clsx from "clsx";
import { useMemo, useState } from "react";

import { PopoverSheet } from "@/components/ui";
import { BookIcon, ChevronDownIcon, FileTextIcon, type IconComponent, LayersIcon, UserIcon } from "@/components/ui/icons";
import { chatText } from "@/i18n/messages/chat";
import { plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useKnowledgeBases } from "@/modules/knowledge/queries";
import { spaceType, useMySpaces, type Space } from "@/modules/spaces";

import type { ConversationScope } from "../api";

/**
 * What a scope reads as (preview `scopeLabel` / `scopePlaceholder`): the readable collections and spaces it may hold,
 * its button label and icon, and the composer placeholder ("the placeholder says where the question goes").
 */
export function useScope(scope: ConversationScope) {
  const m = useMessages();
  const t = useMessages(chatText);
  const { workspace, hasModule, settings, member } = useWorkspace();
  const personal = member?.personalCollection;
  const bases = useKnowledgeBases();
  const spaces = useMySpaces();
  // Readable bases; personal ones only when they're mine (admins can read others' "My files"). A visitor has none.
  const readable = useMemo(
    () => (bases.data ?? []).filter((b) => b.access !== "LOCKED" && (b.itemType !== "PERSONAL" || (!!personal && b.name === personal))),
    [bases.data, personal],
  );
  const readableNames = useMemo(() => new Set(readable.map((b) => b.name ?? "")), [readable]);
  // Spaces offered as a scope: mine, with knowledge I can read.
  const scopeSpaces = useMemo(
    () => (hasModule("spaces") ? (spaces.data ?? []).filter((s) => s.callerRole && (s.collections ?? []).some((c) => readableNames.has(c))) : []),
    [hasModule, spaces.data, readableNames],
  );
  const spaceName = scope.spaces?.[0];
  const space = spaceName && hasModule("spaces") ? ((spaces.data ?? []).find((s) => s.name === spaceName) ?? null) : null;
  const nameOf = (b: (typeof readable)[number]) => (personal && b.name === personal ? m.nav.myFiles : (b.displayName ?? ""));
  const chosen = (scope.collections ?? []).map((c) => readable.find((b) => b.name === c)).filter((b) => !!b);
  const names = chosen.map(nameOf);
  /* Single documents: a conversation started beside a quiz searches only the documents the quiz was made from. */
  const documents = space ? 0 : (scope.documents?.length ?? 0);
  const wsName = workspace.displayName ?? t.composer.yourWorkspace;
  const allLabel = t.composer.all({ name: wsName });

  let label = allLabel;
  let placeholder = hasModule("spaces") ? t.composer.askAnythingIn({ name: wsName }) : t.composer.askAnything;
  let icon: IconComponent = LayersIcon;
  if (space) {
    label = space.displayName;
    placeholder = t.composer.askAbout({ name: space.displayName });
    icon = spaceType(space.spaceType, settings ?? undefined).icon;
  } else if (documents) {
    label = plural(documents, "document");
    placeholder = t.composer.askAbout({ name: label });
    icon = FileTextIcon;
  } else if (names.length) {
    label = names.length === 1 ? names[0]! : `${names[0]} +${names.length - 1}`;
    placeholder = names.length === 1 ? t.composer.askAbout({ name: names[0]! }) : t.composer.askAboutMore({ name: names[0]!, more: names.length - 1 });
    icon = BookIcon;
  }
  return { readable, readableNames, scopeSpaces, space, documents, chosen, nameOf, allLabel, label, placeholder, icon, on: !!space || documents > 0 || names.length > 0 };
}

/**
 * "Search in" (preview `scopeBtn` + `PO['chat-scope']`): one choice — the whole workspace, one of my spaces, or specific
 * collections. Only that last choice reveals the collection checklist (multi-select), so a space and a collection
 * with the same name never sit side by side. A conversation about given documents shows them as its choice until another
 * is made.
 */
export function ScopePicker({ scope, onChange }: { scope: ConversationScope; onChange: (scope: ConversationScope) => void }) {
  const t = useMessages(chatText);
  const { settings, member } = useWorkspace();
  const mine = member?.personalCollection;
  const s = useScope(scope);
  // "Specific collections" chosen before any collection is ticked.
  const [pickKbs, setPickKbs] = useState(false);
  const mode = s.space ? `sp:${s.space.name}` : s.documents ? "docs" : s.chosen.length || pickKbs ? "kbs" : "all";
  const Icon = s.icon;

  const setMode = (value: string) => {
    if (value === "kbs") {
      setPickKbs(true);
      if (s.space || s.documents) onChange({});
      return;
    }
    setPickKbs(false);
    onChange(value.startsWith("sp:") ? { spaces: [value.slice(3)] } : {});
  };
  const toggleKb = (name: string) => {
    setPickKbs(true);
    const current = s.space ? [] : (scope.collections ?? []).filter((c) => s.readableNames.has(c));
    onChange({ collections: current.includes(name) ? current.filter((c) => c !== name) : [...current, name] });
  };

  const option = (value: string, icon: IconComponent, label: string, meta: string) => {
    const OptIcon = icon;
    const on = mode === value;
    return (
      <label key={value} className={clsx("chat-opt", on && "is-on")}>
        <input type="radio" name="chat-scope" value={value} checked={on} onChange={() => setMode(value)} />
        <span className="radio__control" aria-hidden />
        <OptIcon className="i i-sm chat-opt__icon" aria-hidden />
        <span className="chat-opt__body">
          <span className="chat-opt__label truncate" translate={value === "all" ? undefined : "no"}>
            {label}
          </span>
          {meta ? <span className="chat-opt__meta truncate">{meta}</span> : null}
        </span>
      </label>
    );
  };

  return (
    <PopoverSheet
      title={t.composer.searchIn}
      className="chat-scope-popover"
      onOpenChange={(open) => !open && !s.chosen.length && setPickKbs(false)}
      trigger={
        <Button variant="ghost" size="sm" id="chat-scope" className={clsx("chat-scope", s.on && "chat-scope--on")} aria-label={t.composer.searchInLabel({ label: s.label })}>
          <Icon className="i" aria-hidden />
          <span title={s.label} translate={s.on ? "no" : undefined}>
            {s.label}
          </span>
          <ChevronDownIcon className="i" aria-hidden />
        </Button>
      }
    >
      <div className="chat-scope-pop">
        <div className="chat-scope-pop__group" role="radiogroup" aria-label={t.composer.searchIn}>
          {s.documents ? option("docs", FileTextIcon, s.label, "") : null}
          {option("all", LayersIcon, s.allLabel, plural(s.readable.length, "collection"))}
          {s.scopeSpaces.map((sp: Space) =>
            option(`sp:${sp.name}`, spaceType(sp.spaceType, settings ?? undefined).icon, sp.displayName, t.composer.spaceMeta({ collections: plural((sp.collections ?? []).filter((c) => s.readableNames.has(c)).length, "collection") })),
          )}
          {option("kbs", BookIcon, t.composer.specific, mode === "kbs" && s.chosen.length ? t.composer.selected(s.chosen.length) : t.composer.chooseCollections)}
        </div>
        {mode === "kbs" ? (
          <div className="chat-scope-pop__kbs" role="group" aria-label={t.composer.collections}>
            {[...s.readable].sort((a, b) => Number(!!mine && b.name === mine) - Number(!!mine && a.name === mine)).map((b) => {
              const personal = !!mine && b.name === mine;
              const KbIcon = personal ? UserIcon : BookIcon;
              return (
                <Checkbox key={b.name} isSelected={(scope.collections ?? []).includes(b.name ?? "")} onChange={() => toggleKb(b.name ?? "")}>
                  <Checkbox.Content className="checkbox__label">
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <KbIcon className="i i-sm chat-opt__icon" aria-hidden />
                    <span className="chat-opt__body">
                      <span className="chat-opt__label truncate" translate="no">
                        {s.nameOf(b)}
                      </span>
                      <span className="chat-opt__meta">{personal ? t.composer.onlyYou : plural(b.collection?.documentCount ?? 0, "document")}</span>
                    </span>
                  </Checkbox.Content>
                </Checkbox>
              );
            })}
          </div>
        ) : null}
      </div>
    </PopoverSheet>
  );
}
