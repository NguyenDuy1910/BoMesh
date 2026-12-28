"use client";

import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Plus, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

import { PageChrome } from "@/components/shell/page-chrome";
import { FileIcon } from "@/components/ui/FileIcon";
import { chatText } from "@/i18n/messages/chat";
import { resourceId } from "@/lib/api/client";
import { useAppear } from "@/lib/appear";
import { rel } from "@/lib/format";
import { useLang, useMessages } from "@/lib/i18n";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import { templatesQuery, useComposerFiles } from "@/modules/artifacts";
import { batchGetItems, itemName, type Item } from "@/modules/knowledge/api";
import { useItemsByName, useRecentItems } from "@/modules/knowledge/queries";
import { GettingStarted } from "@/modules/onboarding/components/GettingStarted";
import { useOnboarding, type StartSteps } from "@/modules/onboarding/model";
import { conversationTitle, usePinnedConversations, useRecentConversations, type Conversation } from "@/modules/projects";
import { conversationTime } from "@/modules/projects/conversations";

import type { ConversationScope } from "../api";
import { modeKeyOf, modeHref, setNewChatStart, templateRequest } from "../newChat";
import { useAssistant } from "../queries";
import { useStartConversation } from "../useStartConversation";
import { setDraft } from "./Composer";
import { ModeStarts } from "./ModeStarts";
import { focusComposer, NewChatBox, useChatMode } from "./NewChatBox";

/** What an address can hand New chat beside the mode (`mode` stays in the address; these are taken once and removed). */
const PAYLOAD_KEYS = ["q", "send", "scope", "space", "doc", "project", "template"];

/**
 * New chat (`/chat`, preview `P.chats`): the heading (the assistant's welcome line; a new member's name), one lead line
 * (the chosen mode's description; a new member in the default mode: what the workspace is for), the mode tabs and the
 * composer, then what fits the mode under it: a mode with templates shows them as quick starts; the others keep Ask's
 * suggestions, Getting started for new members (modules/onboarding), what you just read as one-click context, and — when
 * some exist — the conversations whose answers rely on documents that changed since. All your conversations are the
 * sidebar's Recent list. The heading and the modes are final at the first paint when the assistant was kept with the
 * workspace context (only a context kept before it held the assistant holds them, then fades them in). What lands under
 * the composer only ever appends below and fades in (`UnderComposer`). Until the member's read model has loaded the
 * canvas is busy (the product tour waits for it). A visitor gets the welcome line, the composer (sending asks them to
 * sign in) and the assistant's starters; nothing of their own.
 *
 * The address: `mode` is the assistant mode's key (absent: the default) and stays, so a mode can be linked, reloaded and
 * left with Back. Everything else is taken once, then removed: `q` is the composer's text (`send=1` sends it at once),
 * `scope` (collection item IDs, repeatable), `space` (space ID: the conversation's scope), `doc` (document item IDs,
 * repeatable or comma-separated → attached), `project` (project ID) and `template` (a template key of the mode's kind:
 * its request fills the composer, as its tile does); nothing is created. A visitor's `q` waits in the composer; the
 * rest needs membership.
 */
export function ChatHome() {
  const t = useMessages(chatText);
  const { id: ws, hasModule, workspace, member, visitor } = useWorkspace();
  const session = useSession();
  const assistant = useAssistant();
  const onboarding = useOnboarding();
  const router = useRouter();
  const client = useQueryClient();
  const params = useSearchParams();
  const files = useComposerFiles("new");
  const lang = useLang();
  const { mode, modes, pending: modesPending } = useChatMode();
  const { start } = useStartConversation();

  /* What the address hands over is taken once (a link may bring more while this page is open), then the address keeps
     only its mode. */
  const search = params.toString();
  const taken = useRef<string | null>(null);
  useEffect(() => {
    if (!PAYLOAD_KEYS.some((k) => params.has(k))) {
      taken.current = null;
      return;
    }
    if (taken.current === search) return;
    taken.current = search;
    const q = (params.get("q") ?? "").trim();
    const entry = modeKeyOf(params.get("mode"));
    const here = modeHref(entry);
    if (visitor) {
      router.replace(here);
      if (q) setDraft("new", q);
      focusComposer();
      return;
    }
    const space = params.get("space");
    const scope: ConversationScope =
      space && hasModule("spaces")
        ? { spaces: [`workspaces/${ws}/spaces/${space}`] }
        : params.getAll("scope").length
          ? { collections: params.getAll("scope").map((c) => itemName(ws, c)) }
          : {};
    const docIds = [...new Set(params.getAll("doc").flatMap((d) => d.split(",")).filter(Boolean))].slice(0, 10);
    const project = params.get("project");
    const templateKey = params.get("template");
    /* The mode the address names, as the list known now says it (the conversation is created in it). */
    const entryMode = modes.find((m) => m.key === entry) ?? modes[0];
    router.replace(here);
    void (async () => {
      const loaded = new Map((await batchGetItems(ws, docIds, { view: "FULL" }).catch(() => [])).map((i) => [resourceId(i.name), i]));
      const items = docIds.map((d) => loaded.get(resourceId(d))).filter((i) => !!i && i.itemKind === "DOCUMENT");
      if (q && params.get("send") === "1") {
        await start({
          question: q,
          mode: entryMode?.key,
          scope,
          attachments: items.map((i) => i!.name ?? ""),
          files: items.map((i) => ({ name: i!.displayName ?? "", item: i!.name, mime: i!.document?.mimeType })),
          project,
          replaceRunning: true,
        });
        return;
      }
      setNewChatStart({ scope, project });
      if (items.length) files.addRefs(items.map((i) => i!));
      /* A template of the mode's kind fills the composer as its tile does (the server's list: read once, kept). */
      const kind = entryMode?.templateKind;
      const template = templateKey && kind ? (await client.fetchQuery(templatesQuery(ws)).catch(() => [])).find((x) => x.kind === kind && x.key === templateKey) : undefined;
      if (template) {
        const request = templateRequest(template, lang);
        setDraft("new", request.text);
        focusComposer(request.pick);
        return;
      }
      if (q) setDraft("new", q);
      focusComposer();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `params` is read as of `search`
  }, [search, router, client, ws, hasModule, start, files, visitor]);

  const name = session?.user.displayName || member?.displayName || session?.user.email || "";
  const loading = visitor ? assistant.isPending : onboarding.home.isPending || assistant.isPending;
  const isNew = onboarding.isNew;
  const fresh = isNew && (!mode || mode.key === modes[0]?.key);
  /* Only a workspace context kept before it held the assistant leaves the welcome line and the lead to arrive (held,
     then faded in). */
  const welcomeIn = useAppear(assistant.isPending);
  const title = isNew ? t.home.welcome({ name }) : assistant.isPending ? "\u00a0" : assistant.data?.welcomeMessage || t.home.ask;
  const lead = fresh ? t.home.lead({ name: workspace.displayName ?? "" }) : mode?.description || (modesPending && !visitor ? "\u00a0" : "");
  return (
    <div className="chat-canvas" aria-busy={loading}>
      {/* The welcome is this page's heading: the top row stays empty. */}
      <PageChrome hero />
      <div className="chat-canvas__inner">
        {/* Known at the first paint and never changed under the reader. The lead is the mode's own line. */}
        <h1 className={clsx("chat-canvas__title", !isNew && welcomeIn)}>{title}</h1>
        {lead ? <p className={clsx("chat-canvas__lead", !fresh && welcomeIn)}>{lead}</p> : null}
        <NewChatBox autoFocus />
        {visitor ? null : mode?.templateKind ? (
          /* A mode with templates: nothing competes with the box; its templates wait under it as quick starts. */
          <ModeStarts kind={mode.templateKind} />
        ) : (
          <UnderComposer settled={!loading} starting={onboarding.starting} steps={onboarding.steps} onHide={onboarding.setHidden} />
        )}
      </div>
    </div>
  );
}

/**
 * What lands under Ask's composer after the first paint, in a fixed order — Getting started (a new member who hasn't
 * hidden it), what you just read, the conversations to review — each shown only once everything above it has settled
 * (`settled`: the member's read model and the assistant, which also fill the suggestions row and Getting started's
 * steps), so an arrival only ever appends below and nothing already painted moves. Every read starts at once; only the
 * showing waits. What arrives fades in (`useAppear`).
 */
function UnderComposer({ settled, starting, steps, onHide }: { settled: boolean; starting: boolean; steps: StartSteps; onHide: (hidden: boolean) => void }) {
  const t = useMessages(chatText);
  const justRead = useJustRead();
  const review = useToReview();
  const startIn = useAppear(!settled);
  const justReadIn = useAppear(!settled || justRead.pending);
  const reviewIn = useAppear(!settled || justRead.pending || review.pending);
  if (!settled) return null;
  return (
    <>
      {starting ? <GettingStarted className={startIn} steps={steps} onHide={onHide} /> : null}
      {justRead.docs.length ? <JustRead className={justReadIn} label={t.home.justRead} docs={justRead.docs} /> : null}
      {!justRead.pending && review.stale.length ? <ToReview className={reviewIn} stale={review.stale} /> : null}
    </>
  );
}

/** Up to three documents you opened lately, not already attached, and whether they are still loading. */
function useJustRead(): { docs: Item[]; pending: boolean } {
  const files = useComposerFiles("new");
  const recent = useRecentItems(8);
  const loaded = useItemsByName((recent.data ?? []).map((r) => r.item));
  const attached = new Set(files.files.map((f) => f.item));
  const docs = (recent.data ?? [])
    .flatMap((r) => (r.item ? (loaded.items.get(r.item) ?? []) : []))
    .filter((i) => i.itemKind === "DOCUMENT" && !attached.has(i.name))
    .slice(0, 3);
  return { docs, pending: recent.isPending || loaded.isPending };
}

/** What you just read, as one-click context for the next question (preview `chat-ref`). */
function JustRead({ label, docs, className }: { label: string; docs: Item[]; className?: string }) {
  const files = useComposerFiles("new");
  return (
    <div className={clsx("chat-context", className)} role="group" aria-label={label}>
      <span className="chat-context__label">{label}</span>
      {docs.map((d) => (
        <button
          key={d.name}
          type="button"
          className="chat-context__doc"
          onClick={() => {
            files.addRefs([d]);
            focusComposer();
          }}
        >
          <FileIcon size="sm" mime={d.document?.mimeType} name={d.document?.fileName ?? d.displayName} />
          <span className="truncate" title={d.displayName} translate="no">
            {d.displayName}
          </span>
          <Plus className="i i-xs" aria-hidden />
        </button>
      ))}
    </div>
  );
}

/** Recent conversations (the sidebar's Recent list — pinned and recent, the same shared reads) whose answers rely on
 *  documents that changed since, and whether those lists are still loading. */
function useToReview(): { stale: Conversation[]; pending: boolean } {
  const pinned = usePinnedConversations();
  const recent = useRecentConversations();
  const stale = [...(pinned.data?.conversations ?? []), ...(recent.data?.conversations ?? [])]
    .filter((c) => c.outdatedSources?.length)
    .sort((a, b) => conversationTime(b) - conversationTime(a));
  return { stale, pending: pinned.isPending || recent.isPending };
}

/** The conversations to review, the newest three. */
function ToReview({ stale, className }: { stale: Conversation[]; className?: string }) {
  const t = useMessages(chatText);
  return (
    <section className={clsx("chat-review", className)} aria-labelledby="chat-review-h">
      <h2 className="chat-review__title" id="chat-review-h">
        <RotateCcw className="i i-sm" aria-hidden />
        <span>{t.home.toReview(stale.length)}</span>
      </h2>
      {stale.slice(0, 3).map((c) => (
        <Link key={c.name} className="chat-review__item" href={`/chat/${resourceId(c.name)}`}>
          <span className="chat-review__name truncate" translate="no">
            {conversationTitle(c)}
          </span>
          <StaleLine conversation={c} />
        </Link>
      ))}
    </section>
  );
}

/** "⟳ {document} changed · when" (preview `staleLine`). */
function StaleLine({ conversation }: { conversation: Conversation }) {
  const t = useMessages(chatText);
  const sources = conversation.outdatedSources ?? [];
  const first = sources[0];
  if (!first) return null;
  // One text run after the name ("changed · 3 h ago"), so the localizer reads it whole.
  const when = first.updateTime ? ` · ${rel(first.updateTime)}` : "";
  return (
    <span className="conv-stale">
      <RotateCcw className="i i-xs" aria-hidden />
      <span className="truncate">
        {sources.length > 1 ? (
          t.home.sourcesChanged({ count: sources.length, when })
        ) : (
          <>
            <span translate="no">{first.displayName}</span>
            {t.home.changed({ when })}
          </>
        )}
      </span>
    </span>
  );
}
