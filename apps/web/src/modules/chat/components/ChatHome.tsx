"use client";

import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

import { PageChrome } from "@/components/shell/page-chrome";
import { RetryIcon } from "@/components/ui/icons";
import { chatText } from "@/i18n/messages/chat";
import { resourceId } from "@/lib/api/client";
import { useAppear } from "@/lib/appear";
import { rel } from "@/lib/format";
import { useLang, useMessages } from "@/lib/i18n";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import { templatesQuery, useComposerFiles } from "@/modules/artifacts";
import { batchGetItems, itemName } from "@/modules/knowledge/api";
import { useHasDocuments } from "@/modules/knowledge/browse/useCatalog";
import { conversationTitle, usePinnedConversations, useRecentConversations, type Conversation } from "@/modules/projects";
import { conversationTime } from "@/modules/projects/conversations";
import { SampleQuestions, SamplesEntry, takeHandoff, useHandoff, useOwnWork } from "@/modules/samples";

import type { ConversationScope } from "../api";
import { setDraft } from "../drafts";
import { isNewMember, modeKeyOf, modeHref, ownStarters, setNewChatStart } from "../newChat";
import { useAssistant } from "../queries";
import { useStartConversation } from "../useStartConversation";
import { useSampleQuestion, useTemplateStart } from "../useTemplateStart";
import { ExampleQuestions } from "./ExampleQuestions";
import { ModeStarts } from "./ModeStarts";
import { focusComposer, NewChatBox, useChatMode } from "./NewChatBox";

/** What an address can hand New chat beside the mode (`mode` stays in the address; these are taken once and removed). */
const PAYLOAD_KEYS = ["q", "send", "scope", "space", "doc", "project", "template"];

/**
 * New chat (`/chat`, preview `P.chats`): the heading (the assistant's welcome line, else the interface's own; a new member's
 * name), one lead line (the chosen mode's description; a new member in the default mode: what can be done here), the mode
 * tabs and the composer. What waits under it follows what the person has here (`useOwnWork`):
 *
 * - nothing of their own, a visitor included: the mode's quick starts; in Ask, questions on real documents
 *   (`SampleQuestions`). Example questions show only when the workspace wrote its own and has documents to ask about.
 * - their own work: the mode's quick starts, or example questions (the samples instead while the workspace has no document
 *   to answer them from) and — when some exist — the conversations whose answers
 *   rely on documents that changed since; the samples are one quiet line at the end.
 *
 * All your conversations are the sidebar's Recent list. The heading, the modes and the questions are final at the first
 * paint when the assistant was kept with the workspace context; what lands under them only ever appends below and fades in.
 * A file chosen on the way here (a sample's "Use my file", an empty screen) waits in the samples' store and is attached once
 * New chat is the member's.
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
  const router = useRouter();
  const client = useQueryClient();
  const params = useSearchParams();
  const files = useComposerFiles("new");
  const lang = useLang();
  const { mode, modes, pending: modesPending } = useChatMode();
  const { start } = useStartConversation();
  const startTemplate = useTemplateStart();
  const askSample = useSampleQuestion();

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
      if (template) return startTemplate(template);
      if (q) setDraft("new", q);
      focusComposer();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `params` is read as of `search`
  }, [search, router, client, ws, hasModule, start, startTemplate, files, visitor]);

  /* A file of their own, chosen before New chat (or signing in) let it be attached. */
  const handoff = useHandoff();
  const canAttach = !visitor && !!member?.personalCollection;
  const { addFiles } = files;
  useEffect(() => {
    if (!handoff || !canAttach) return;
    const taken = takeHandoff();
    if (!taken) return;
    if (taken.text) setDraft("new", taken.text);
    addFiles(taken.files);
    focusComposer();
  }, [handoff, canAttach, addFiles]);

  const name = session?.user.displayName || member?.displayName || session?.user.email || "";
  const isNew = !visitor && isNewMember(member?.joinTime);
  const isDefault = !mode || mode.key === modes[0]?.key;
  const fresh = isNew && isDefault;
  /* Only a workspace context kept before it held the assistant leaves the welcome line and the lead to arrive (held,
     then faded in). */
  const welcomeIn = useAppear(assistant.isPending);
  const title = isNew ? t.home.welcome({ name }) : assistant.isPending ? "\u00a0" : assistant.data?.welcomeMessage || t.home.ask;
  const lead = fresh ? t.home.lead : mode?.description || (modesPending ? "\u00a0" : "");
  /* Not known yet: someone who joined long ago has work here; someone new waits a moment for the answer. */
  const known = useOwnWork();
  const own = known ?? (isNew ? null : true);
  const starters = own === false && !mode?.templateKind && ownStarters(assistant.data?.starterPrompts, member?.roles).length > 0;
  /* A mode without quick starts offers questions about the workspace's documents: with none to answer from, its samples. */
  const documents = useHasDocuments({ enabled: starters || (own === true && !visitor && !!mode && !mode.templateKind) });
  const nothingToAsk = own === true && !visitor && !mode?.templateKind && documents === false;
  const loading = assistant.isPending || own === null;
  const asksSamples = !mode?.templateKind && (own === false || nothingToAsk);
  /* A sample document waits in the composer: its finished sample is linked beside it. */
  const attached = files.files.find((f) => f.sample)?.sample;
  return (
    <div className="chat-canvas" aria-busy={loading}>
      {/* The welcome is this page's heading: the top row stays empty. */}
      <PageChrome hero />
      <div className="chat-canvas__inner">
        {/* Known at the first paint and never changed under the reader. The lead is the mode's own line. */}
        <h1 className={clsx("chat-canvas__title", !isNew && welcomeIn)}>{title}</h1>
        {lead ? <p className={clsx("chat-canvas__lead", !fresh && welcomeIn)}>{lead}</p> : null}
        <NewChatBox autoFocus />
        {own === null ? null : (
          <>
            {/* Ask's own examples: always with work of one's own, else only the workspace's. */}
            {mode?.templateKind ? <ModeStarts kind={mode.templateKind} /> : (own ? !nothingToAsk : starters && documents) ? <ExampleQuestions mode={mode} /> : null}
            {asksSamples ? <SampleQuestions value={attached?.id} onAsk={askSample} /> : null}
            {own && !mode?.templateKind && !visitor ? <ToReview settled={!loading} /> : null}
            {attached ? null : <SamplesEntry />}
          </>
        )}
      </div>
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

/** The conversations to review, the newest three: shown once everything above has settled, so an arrival only ever appends
 *  below and nothing already painted moves. */
function ToReview({ settled }: { settled: boolean }) {
  const t = useMessages(chatText);
  const { stale, pending } = useToReview();
  const appear = useAppear(!settled || pending);
  if (!settled || !stale.length) return null;
  return (
    <section className={clsx("chat-review", appear)} aria-labelledby="chat-review-h">
      <h2 className="chat-review__title" id="chat-review-h">
        <RetryIcon className="i i-sm" aria-hidden />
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
      <RetryIcon className="i i-xs" aria-hidden />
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
