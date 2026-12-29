"use client";

import { useSyncExternalStore } from "react";

import type { ArtifactTemplate } from "@/modules/artifacts/api";

import type { Assistant, ConversationScope } from "./api";

/**
 * New chat's model and store (preview `chat-modes.js`): the assistant modes the server lists
 * (`WorkspaceAssistant.modes`), the address that names one, the template tiles' text, and the choices that survive
 * navigation like the draft does. Nothing here names a mode: the list is rendered as it comes, its first entry is the
 * default (a plain `/chat` address, no chip on its conversations). The documents are `useComposerFiles("new")`, shared
 * by every mode. No React components here, so the shell can send New chat back to its default mode without loading the
 * page, and the address building runs under `node --test`.
 */

/* ═══════════════ Modes ═══════════════ */

/** One mode the server offers now: `key` (Conversation.mode), `title`, `description`, `placeholder` shown verbatim,
 *  `templateKind` when its starters are that kind's templates, else its `examples`. */
export type AssistantMode = NonNullable<Assistant["modes"]>[number];

/** A mode key as Conversation.mode takes it; anything else in an address is ignored. */
const MODE_KEY = /^[a-z][a-z0-9-]{0,62}$/;

/** The mode key an address names, when it is shaped like one (whether it is offered is the list's to say). */
export function modeKeyOf(value: string | null | undefined): string | null {
  return value && MODE_KEY.test(value) ? value : null;
}

/** The mode New chat shows: the one the address names while it is listed, else the default (the list's first). */
export function shownMode(modes: readonly AssistantMode[] | undefined, value: string | null | undefined): AssistantMode | null {
  return modes?.find((m) => !!m.key && m.key === value) ?? modes?.[0] ?? null;
}

/** The default mode (the list's first) keeps a plain address and shows no chip on its conversations. */
export function isDefaultMode(modes: readonly AssistantMode[] | undefined, key: string | null | undefined): boolean {
  return !key || key === modes?.[0]?.key;
}

/** The mode whose starters are templates of `kind` (QUIZ, DRAFT): where work of that kind is made and changed. */
export function modeForKind(modes: readonly AssistantMode[] | undefined, kind: string | null | undefined): AssistantMode | null {
  return (kind && modes?.find((m) => m.templateKind === kind)) || null;
}

/** A question a card under the composer offers. */
export interface ExampleQuestion {
  title?: string;
  prompt: string;
  icon?: string;
  tone?: string;
}

const MAX_EXAMPLES = 6;

/** The workspace's starter prompts for one of the caller's roles, else those for every role (GetMemberHome picks them the
 *  same way); empty when it set none. */
export function ownStarters(starters: Assistant["starterPrompts"], roles: readonly string[] | undefined): ExampleQuestion[] {
  const written = (starters ?? []).flatMap((s) => (s.prompt?.trim() ? [{ title: s.title, prompt: s.prompt.trim(), roles: s.roles ?? [] }] : []));
  const mine = written.filter((s) => s.roles.some((r) => roles?.includes(r)));
  return (mine.length ? mine : written.filter((s) => !s.roles.length)).map(({ title, prompt }) => ({ title, prompt }));
}

/** The questions under the composer: the workspace's own starters, else the mode's examples. */
export function exampleQuestions(starters: Assistant["starterPrompts"], roles: readonly string[] | undefined, mode: AssistantMode | null): ExampleQuestion[] {
  const own = ownStarters(starters, roles);
  const list: ExampleQuestion[] = own.length
    ? own
    : (mode?.examples ?? []).flatMap((e) => (e.prompt ? [{ title: e.title, prompt: e.prompt, icon: e.icon, tone: e.tone }] : []));
  return list.filter((q, i) => list.findIndex((x) => x.prompt === q.prompt) === i).slice(0, MAX_EXAMPLES);
}

/** What a link into New chat brings: documents (item names or bare IDs), a space (name or bare ID), text for the box
 *  and a template whose request fills it. Nothing is sent. */
export interface ModeLink {
  docs?: readonly string[];
  space?: string | null;
  q?: string;
  template?: string;
}

const bare = (name: string) => name.split("/").pop() ?? name;

/**
 * New chat in a mode: `/chat?mode=<key>&doc=a,b&space=s&template=t&q=…` (`key` null or the default's: no `mode`).
 * ChatHome takes `doc`, `space`, `template` and `q` once; `mode` stays, so the mode can be linked, reloaded and left
 * with Back. IDs are bare.
 */
export function modeHref(key: string | null | undefined, { docs = [], space, q, template }: ModeLink = {}): string {
  const p = new URLSearchParams();
  if (key) p.set("mode", key);
  const ids = docs.map(bare).filter(Boolean);
  if (ids.length) p.set("doc", ids.join(","));
  if (space) p.set("space", bare(space));
  if (template) p.set("template", template);
  if (q?.trim()) p.set("q", q.trim());
  const s = p.toString().replace(/%2C/g, ",");
  return s ? `/chat?${s}` : "/chat";
}

/* ═══════════════ New members ═══════════════ */

const NEW_FOR = 30 * 86_400_000;

/** In their first 30 days since `joinTime` (an unknown join time is not new): New chat greets them by name. */
export function isNewMember(joinTime: string | undefined, now = Date.now()): boolean {
  const joined = Date.parse(joinTime ?? "");
  return Number.isFinite(joined) && now - joined < NEW_FOR;
}

/* ═══════════════ Templates ═══════════════ */

/**
 * A template's text (title, description, an example) in the reader's language, else Vietnamese (the profiles' source),
 * else whatever it has.
 */
export function templateText(map: Readonly<Record<string, string>> | undefined, lang: string): string {
  return map?.[lang] ?? map?.vi ?? Object.values(map ?? {})[0] ?? "";
}

/**
 * A template as a request the person edits (preview `request(t)`): `"{title}: {first example}"`, the server's own
 * words. `pick` is where the example sits, selected so typing replaces it.
 */
export function templateRequest(template: ArtifactTemplate, lang: string): { text: string; pick: [number, number] } {
  const head = `${templateText(template.title, lang) || template.key || ""}: `;
  const example = templateText(template.examples?.[0], lang);
  return { text: head + example, pick: [head.length, head.length + example.length] };
}

/* ═══════════════ Store ═══════════════ */

interface NewChatStart {
  scope: ConversationScope;
  project: string | null;
}

let newChatStart: NewChatStart = { scope: {}, project: null };
const listeners = new Set<() => void>();

/** Sets the new-chat composer's scope or project (URL entry on `/chat`, Search in). */
export function setNewChatStart(next: Partial<NewChatStart>) {
  newChatStart = { ...newChatStart, ...next };
  for (const l of listeners) l();
}

/**
 * New chat as the sidebar, ⌘K and ⌘⇧O open it: the default mode, keeping the documents and the typed text. Already on
 * New chat in another mode, the address goes back to the plain one (replaced: opening New chat is not a step Back
 * should undo).
 */
export function openNewChat() {
  if (typeof window === "undefined" || window.location.pathname !== "/chat") return;
  if (new URLSearchParams(window.location.search).has("mode")) window.history.replaceState(null, "", "/chat");
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNewChatStart(): NewChatStart {
  return useSyncExternalStore(subscribe, () => newChatStart, () => newChatStart);
}
