"use client";

import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Plus, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

import { PageChrome } from "@/components/shell/page-chrome";
import { toast } from "@/components/ui";
import { FileIcon } from "@/components/ui/FileIcon";
import { chatText } from "@/i18n/messages/chat";
import { resourceId } from "@/lib/api/client";
import { useAppear } from "@/lib/appear";
import { rel } from "@/lib/format";
import { textOf, useMessages } from "@/lib/i18n";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import { MAX_ATTACHMENTS, templatesQuery, useComposerFiles, type ArtifactTemplate } from "@/modules/artifacts";
import { batchGetItems, itemName, type Item } from "@/modules/knowledge/api";
import { useItemsByName, useRecentItems } from "@/modules/knowledge/queries";
import { GettingStarted } from "@/modules/onboarding/components/GettingStarted";
import { useOnboarding, type StartSteps } from "@/modules/onboarding/model";
import { conversationTitle, usePinnedConversations, useRecentConversations, type Conversation } from "@/modules/projects";
import { conversationTime } from "@/modules/projects/conversations";

import type { ConversationScope } from "../api";
import { chatHref, chatModeOf, practiceFromParams, reportFromParams, setNewChatStart } from "../newChat";
import { useAssistant } from "../queries";
import { useStartConversation } from "../useStartConversation";
import { setDraft } from "./Composer";
import { focusComposer, NewChatBox, useChatMode } from "./NewChatBox";
import { PracticeStarts } from "./PracticeStarts";
import { ReportStarts } from "./ReportStarts";

/** What an address can hand New chat beside the job (`mode` stays in the address; these are taken once and removed). */
const PAYLOAD_KEYS = ["q", "send", "scope", "space", "doc", "project", "count", "mix", "format", "minutes", "type", "layout", "draft", "template"];

/**
 * New chat (`/chat`, preview `P.chats`): the heading (the assistant's welcome line; a new member's name and one line on what
 * the workspace is for; a job's own title and lead), the composer and its suggestions, Getting started for new members
 * (modules/onboarding), what you just read as one-click context, and — when some exist — the conversations whose answers
 * rely on documents that changed since. All your conversations are the sidebar's Recent list. The heading is final at the
 * first paint: whether you are new comes from your membership and the welcome line from the assistant kept with the
 * workspace context (only a context kept before it held the assistant holds the line, then fades it in). What lands under
 * the composer only ever appends below and fades in (`UnderComposer`). Until the member's read model has loaded the canvas
 * is busy (the product tour waits for it). A visitor gets the welcome line, the composer (sending asks them to sign in)
 * and the assistant's starters; nothing of their own.
 *
 * The address: `mode` is the job (`practice`, `report`; absent is Ask) and stays, so a job can be linked, reloaded and
 * left with Back. Everything else is taken once, then removed: `q` is the composer's text (`send=1` sends a question at
 * once), `scope` (collection item IDs, repeatable), `space` (space ID), `doc` (document item IDs, repeatable or
 * comma-separated → the chosen documents), `project` (project ID), Practice's setup (`count`, `mix`, `format`, `minutes`:
 * `practiceHref`), Report's (`type`, `layout`, `draft`: `reportHref`) and `template` (a template's key, `templateHref`:
 * its card chosen); nothing is created. A visitor's `q`, job and setup wait in the composer; the rest needs membership.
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
  const mode = useChatMode();
  const { start } = useStartConversation();

  /* Arriving without anything to take (the sidebar, a link, Back, a reload) starts clean of what an earlier address left out. */
  useEffect(() => {
    if (!PAYLOAD_KEYS.some((k) => params.has(k))) setNewChatStart({ leftOut: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on arrival only
  }, []);

  /* What the address hands over is taken once (a quick start or "New quiz" may bring more while this page is open),
     then the address keeps only its job. */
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
    const entryMode = chatModeOf(params.get("mode"));
    const setupOf = (templates: readonly ArtifactTemplate[] = []) =>
      entryMode === "practice" ? { practice: practiceFromParams(params, templates) } : entryMode === "report" ? { report: reportFromParams(params) } : {};
    const here = chatHref(entryMode);
    if (visitor) {
      router.replace(here);
      setNewChatStart(setupOf());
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
    router.replace(here);
    void (async () => {
      /* A quiz template's setup needs the server's list (a visitor can't read it; a type is just its key). */
      const templates = entryMode === "practice" && params.has("template") ? await client.fetchQuery(templatesQuery(ws)).catch(() => []) : [];
      const setup = setupOf(templates);
      const loaded = new Map((await batchGetItems(ws, docIds, { view: "FULL" }).catch(() => [])).map((i) => [resourceId(i.name), i]));
      const items = docIds.map((d) => loaded.get(resourceId(d))).filter((i) => !!i && i.itemKind === "DOCUMENT");
      if (q && params.get("send") === "1" && entryMode === "ask") {
        await start({
          question: q,
          scope,
          attachments: items.map((i) => i!.name ?? ""),
          files: items.map((i) => ({ name: i!.displayName ?? "", item: i!.name, mime: i!.document?.mimeType })),
          project,
          replaceRunning: true,
        });
        return;
      }
      /* A job says what the address held that it can't use: documents no longer open to you, and any past the limit. */
      const fresh = items.filter((i) => !files.files.some((f) => f.item === i!.name));
      if (entryMode !== "ask" && fresh.length > MAX_ATTACHMENTS - files.count) toast(textOf(chatText).compose.tooMany(MAX_ATTACHMENTS), { tone: "accent" });
      setNewChatStart({ scope, project, ...setup, leftOut: docIds.length - items.length });
      if (q) setDraft("new", q);
      if (items.length) files.addRefs(items.map((i) => i!));
      focusComposer();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `params` is read as of `search`
  }, [search, router, client, ws, hasModule, start, files, visitor]);

  const name = session?.user.displayName || member?.displayName || session?.user.email || "";
  const loading = visitor ? assistant.isPending : onboarding.home.isPending || assistant.isPending;
  const isNew = onboarding.isNew;
  const job = mode === "ask" ? null : t[mode];
  /* Only a workspace context kept before it held the assistant leaves the welcome line to arrive (held, then faded in). */
  const welcomeIn = useAppear(assistant.isPending);
  const title = job ? job.title : isNew ? t.home.welcome({ name }) : assistant.isPending ? "\u00a0" : assistant.data?.welcomeMessage || t.home.ask;
  return (
    <div className="chat-canvas" aria-busy={loading}>
      {/* The welcome is this page's heading: the top row stays empty. */}
      <PageChrome hero />
      <div className="chat-canvas__inner">
        {/* Known at the first paint and never changed under the reader. A job has its own title and lead, so the box sits at
            the same height in every job. */}
        <h1 className={clsx("chat-canvas__title", !job && !isNew && welcomeIn)}>{title}</h1>
        {job ? (
          <p className="chat-canvas__lead">{job.lead}</p>
        ) : isNew ? (
          <p className="chat-canvas__lead">{t.home.lead({ name: workspace.displayName ?? "" })}</p>
        ) : null}
        <NewChatBox autoFocus />
        {visitor ? null : mode === "practice" ? (
          /* A job: nothing competes with the box; the server's templates wait under it as a strip of tiles. */
          <PracticeStarts />
        ) : mode === "report" ? (
          <ReportStarts />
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
