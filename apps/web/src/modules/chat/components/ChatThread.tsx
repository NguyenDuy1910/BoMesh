"use client";

import { Button, Skeleton, Tooltip } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useShowWorkSteps } from "@/components/shell/preferences";
import { PageChrome, type Crumb } from "@/components/shell/page-chrome";
import { confirm } from "@/components/ui/Confirm";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { FileIcon } from "@/components/ui/FileIcon";
import { MessageIcon, RetryIcon, ShareIcon, UsersIcon, XIcon } from "@/components/ui/icons";
import { SelectionToolbar } from "@/components/ui/SelectionToolbar";
import { Tip } from "@/components/ui/Tip";
import { toast } from "@/components/ui/Toast";
import { chatText } from "@/i18n/messages/chat";
import { sharesText } from "@/i18n/messages/shares";
import { ApiError, errorMessage, resourceId } from "@/lib/api/client";
import { useAppear } from "@/lib/appear";
import { textOf, useMessages as useCatalogMessages } from "@/lib/i18n";
import { useOpened } from "@/lib/lazy";
import { useWorkspace } from "@/lib/workspace";
import { confirmLeaveFileEdit, fileNameOf, fileViewOf, invalidateArtifact, revisionNumber, showNewVersion, startRevising, useArtifact, useComposerFiles, useFileDrop, useRevising, type Artifact } from "@/modules/artifacts";
import { isSheetView } from "@/modules/artifacts/model";
import { ConversationMenu, useConversationProject } from "@/modules/projects";
import { useMyShare } from "@/modules/shares/queries";
import { useMySpaces } from "@/modules/spaces";
import { useStopWork } from "@/modules/work/useStopWork";

import { chatKeys, submitFeedback, updateConversation, type ConversationScope, type Message } from "../api";
import { isDefaultMode } from "../newChat";
import { useConversation, useMessages, useModes } from "../queries";
import { openAnswerCitation, openFoundSource } from "../open";
import { dismissTurn, sendTurn, sentFiles, stopTurn, useLiveArtifacts, useLiveShape, useStreamingConversation, type AnswerAttempt, type SentFile } from "../runtime";
import { buildThread, RETRY_MODIFIER, type AnswerView, type ThreadRow } from "../thread";
import type { AnswerMarker, FoundSource, Turn } from "../turn";
import { setDraft } from "../drafts";
import { Composer } from "./Composer";
import { quotePassage } from "./quotePassage";
import { ThreadAnswer, UserMessage, type RetryMode } from "./ThreadMessages";

/* The file panel and dialogs load on first open; the thread's first paint needs none of them. */
const FilePanel = dynamic(() => import("@/modules/artifacts/components/FilePanel").then((m) => m.FilePanel), { ssr: false });
const QuizPanel = dynamic(() => import("@/modules/work/components/QuizPanel").then((m) => m.QuizPanel), { ssr: false });
const FeedbackDialog = dynamic(() => import("./FeedbackDialog").then((m) => m.FeedbackDialog), { ssr: false });
const ShareDialog = dynamic(() => import("@/modules/shares/components/ShareDialog").then((m) => m.ShareDialog), { ssr: false });
const ProjectDialogs = dynamic(() => import("@/modules/projects/components/ProjectDialogs").then((m) => m.ProjectDialogs), { ssr: false });

/**
 * The side panel shows what the conversation makes: a generated file — while it is open the thread composer edits it,
 * unless its "Editing" chip was removed (`ctxOff`) — or the quiz an answer has just started, being written. Citations
 * open the shared document preview.
 */
type Panel = { kind: "file"; artifact: string; ctxOff?: boolean } | { kind: "quiz"; artifact: string };

const RETRY_SUFFIX: Record<RetryMode, string> = { again: "", all: "", ...RETRY_MODIFIER };
/** Space above a question brought to the top of the thread (`--pin-gap` in chat.css). */
const PIN_GAP = 16;
const NO_SCOPE: ConversationScope = {};

function ThreadSkeleton() {
  const msg = useCatalogMessages();
  return (
    <div className="chat-thread" aria-busy="true" aria-label={msg.common.loading}>
      {[0, 1].map((i) => (
        <div key={i} className="stack gap-28">
          <div className="chat-msg chat-msg--user">
            <Skeleton style={{ width: 300 - i * 80, height: 44, borderRadius: "var(--radius-3xl)" }} />
          </div>
          <div className="stack gap-8">
            <Skeleton className="skeleton--line" style={{ width: "40%", height: 10 }} />
            <Skeleton className="skeleton--line" style={{ width: "96%" }} />
            <Skeleton className="skeleton--line" style={{ width: "88%" }} />
            <Skeleton className="skeleton--line" style={{ width: "72%" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * `/chat/[id]` (preview `P.chatThread`): the thread, the docked follow-up
 * composer, and the side panel (a generated file, or a quiz being written).
 */
export function ChatThread({ id }: { id: string }) {
  const msg = useCatalogMessages();
  const t = useCatalogMessages(chatText);
  const shareText = useCatalogMessages(sharesText).share;
  const { id: ws } = useWorkspace();
  const router = useRouter();
  const queryClient = useQueryClient();
  const conversation = useConversation(id);
  const messages = useMessages(id);
  const live = useLiveShape(id);
  const liveArtifacts = useLiveArtifacts(id);
  const { modes } = useModes();
  const streamingIn = useStreamingConversation();
  const showSteps = useShowWorkSteps();
  const project = useConversationProject(conversation.data?.name);
  const spaces = useMySpaces();
  const files = useComposerFiles(id);
  const drop = useFileDrop(files);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [commentFor, setCommentFor] = useState<string | null>(null);
  const sharingOpened = useOpened(sharing);
  const feedbackOpened = useOpened(commentFor != null);
  const scroller = useRef<HTMLDivElement>(null);
  /* How tall the message box is (`--dock-h`): on a narrow screen the side panel stops above it, so asking and stopping
     stay at hand, and toasts sit over it (chat.css). */
  const dock = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const page = document.documentElement;
    const sizes = new ResizeObserver(() => page.style.setProperty("--dock-h", `${Math.ceil(el.getBoundingClientRect().height)}px`));
    sizes.observe(el);
    return () => {
      sizes.disconnect();
      page.style.removeProperty("--dock-h");
    };
  }, []);
  /* Scrolling (preview `fitTail`/`pinQuestion`): opening a conversation shows its latest turn; sending, retrying or
     editing brings the question to the top and the answer grows below it — the thread never scrolls by itself while
     the assistant works. `pinned`: a turn was sent in this view, so the last turn keeps room to sit at the top (pure
     CSS, `.chat-turn.is-pinned`: nothing is measured while it streams); `pin`: bring its question there once laid out;
     `shown`: the conversation this view has scrolled into. */
  const [pinned, setPinned] = useState(false);
  const scrolling = useRef({ shown: "", pin: false });

  useEffect(() => {
    setPanel(null);
    setEditing(null);
  }, [id]);

  const conv = conversation.data;
  const title = conv?.displayName || msg.nav.newChat;
  const scope = conv?.scope ?? NO_SCOPE;
  const scoped = !!(scope.collections?.length || scope.spaces?.length || scope.documents?.length);
  const turns = useMemo(() => buildThread(messages.data ?? [], live), [messages.data, live]);
  const rows = useMemo(() => turns.flatMap((t) => t.rows), [turns]);
  const storedByName = useMemo(() => new Map((messages.data ?? []).map((m) => [m.name ?? "", m])), [messages.data]);
  const streamingHere = streamingIn === id;
  /* Work this conversation changed after making it: linked by more than one answer (stored, or the one streaming now,
     which names a work as `revise_artifact` starts changing it). Kept as one joined key so its Set keeps its identity
     across renders and the memoized answers don't re-render for nothing. */
  const revisedKey = useMemo(() => {
    const links = new Map<string, number>();
    const named = [...(messages.data ?? []).flatMap((m) => (m.role === "ASSISTANT" ? (m.artifacts ?? []) : [])), ...(liveArtifacts ? liveArtifacts.split("\n") : [])];
    for (const a of named) links.set(a, (links.get(a) ?? 0) + 1);
    return [...links].flatMap(([a, n]) => (n > 1 ? [a] : [])).sort().join("\n");
  }, [messages.data, liveArtifacts]);
  const revised = useMemo(() => new Set(revisedKey ? revisedKey.split("\n") : []), [revisedKey]);
  /* A work a later message links again is being changed: read it again (its cached copy may say ready), so its cards
     show the change running and poll until it lands. */
  useEffect(() => {
    for (const a of revised) void invalidateArtifact(queryClient, ws, a);
  }, [revised, queryClient, ws]);
  const modeTitle = conv?.mode && !isDefaultMode(modes, conv.mode) ? modes.find((m) => m.key === conv.mode)?.title : undefined;
  const busy = !!streamingIn;
  const error = conversation.error ?? messages.error;
  const loading = conversation.isPending || (messages.isPending && !live);
  /** A thread read after the first paint fades in over its skeleton's place (not one already cached or streaming in). */
  const appear = useAppear(loading);
  /** Your live link to it, if any (the Share button says so). */
  const share = useMyShare(conv?.name ?? "").share;

  /* The file the composer edits: the open panel's file, unless its chip was removed (preview `editTarget`). */
  const target = useArtifact(panel?.kind === "file" && !panel.ctxOff ? panel.artifact : null).data ?? null;
  const revising = useRevising(target?.name ?? "");
  /* Asking for changes is a turn of this conversation that writes the file's next version (`editArtifact`). */
  const askChanges = (instructions: string, file: Artifact) => {
    const artifact = file.name ?? "";
    if (revising) {
      toast(t.thread.waitForVersion({ version: revising, file: fileNameOf(file) }), { tone: "accent" });
      return false;
    }
    const done = startRevising(artifact, revisionNumber(file.revision) + 1);
    const sent = send({
      message: instructions,
      editArtifact: artifact,
      onSettled: (turn) => {
        done();
        if (turn.status === "completed") void showNewVersion(queryClient, ws, artifact);
      },
    });
    if (!sent) done();
    return sent;
  };

  /* Opened: the latest turn; opened on a turn just sent (from New chat's composer): its question at the top. */
  useLayoutEffect(() => {
    const el = scroller.current;
    const s = scrolling.current;
    if (!el || loading || error || s.shown === id) return;
    s.shown = id;
    s.pin = streamingHere;
    setPinned(streamingHere);
    if (!streamingHere) el.scrollTop = el.scrollHeight;
  }, [id, loading, error, streamingHere]);

  /* A turn sent here: its question goes to the top once, as soon as it is laid out with its room. */
  useLayoutEffect(() => {
    const el = scroller.current;
    const s = scrolling.current;
    if (!el || !pinned || !s.pin) return;
    const question = [...el.querySelectorAll<HTMLElement>(".chat-msg--user")].at(-1);
    if (!question) return;
    s.pin = false;
    const top = el.scrollTop + question.getBoundingClientRect().top - el.getBoundingClientRect().top - PIN_GAP;
    el.scrollTo({ top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [pinned, turns]);

  /* ─── Sending ─── */
  const send = useCallback(
    (input: { message: string; attachments?: string[]; files?: SentFile[]; replaceFromMessage?: string; editArtifact?: string; earlier?: AnswerAttempt[]; onSettled?: (turn: Turn) => void }) => {
      if (streamingIn) {
        toast(streamingIn === id ? t.thread.waitForThis : t.thread.waitForOther, { tone: "accent" });
        return false;
      }
      dismissTurn(id);
      scrolling.current.pin = true;
      setPinned(true);
      return sendTurn(queryClient, {
        workspace: ws,
        conversation: id,
        ...input,
        /* The turn may have started a change of work it doesn't name (`revise_artifact` on work an earlier answer
           made): every work of the conversation is read again, so its cards show the change and poll until it lands. */
        onSettled: (turn) => {
          input.onSettled?.(turn);
          const stored = queryClient.getQueryData<Message[]>(chatKeys.messages(ws, id)) ?? [];
          for (const a of new Set([...turn.artifacts, ...stored.flatMap((m) => m.artifacts ?? [])])) void invalidateArtifact(queryClient, ws, a);
        },
      });
    },
    [streamingIn, id, queryClient, ws, t],
  );

  const sendDraft = (message: string) => {
    if (!message || !files.ready) return;
    const sent = target ? askChanges(message, target) : send({ message, attachments: files.attachments, files: sentFiles(files.files) });
    if (sent) {
      setDraft(id, "");
      if (!target) files.clear();
    }
  };

  const onRetry = async (answer: AnswerView, mode: RetryMode) => {
    if (busy) return;
    if (mode === "all") {
      try {
        const updated = await updateConversation(ws, id, { scope: {} }, ["scope"]);
        queryClient.setQueryData(chatKeys.conversation(ws, id), updated);
      } catch (error) {
        toast(errorMessage(error), { tone: "danger" });
        return;
      }
    }
    const current: AnswerAttempt[] =
      answer.message && answer.state !== "streaming"
        ? [{ message: answer.message, text: answer.text, sources: answer.sources, markers: answer.markers, artifacts: answer.artifacts, state: answer.state, rating: answer.rating }]
        : [];
    send({
      message: answer.questionText + RETRY_SUFFIX[mode],
      attachments: answer.files.map((f) => f.item).filter((x): x is string => !!x),
      files: answer.files,
      replaceFromMessage: answer.question,
      earlier: answer.question ? [...answer.earlier, ...current] : [],
    });
  };

  const onEditSave = async (message: Message | undefined, text: string, index: number, sent: SentFile[]) => {
    if (!message?.name) return;
    const later = rows.slice(index + 1).filter((r) => r.kind !== "unanswered").length - 1;
    if (later > 0) {
      const ok = await confirm({
        title: t.thread.editTitle,
        description: t.thread.editDescription(later),
        confirmLabel: t.thread.editConfirm,
        tone: "accent",
      });
      if (!ok) return;
    }
    setEditing(null);
    send({ message: text, replaceFromMessage: message.name, files: sent, attachments: sent.map((f) => f.item).filter((x): x is string => !!x) });
  };

  const onFeedback = async (message: string, rating: "HELPFUL" | "UNHELPFUL" | null, reason?: string, comment?: string) => {
    try {
      const updated = await submitFeedback(ws, id, resourceId(message), { rating: rating ?? "RATING_UNSPECIFIED", ...(reason ? { reason } : {}), ...(comment ? { comment } : {}) });
      queryClient.setQueryData<Message[]>(chatKeys.messages(ws, id), (list) => list?.map((m) => (m.name === updated.name ? updated : m)));
      if (rating) toast(t.thread.feedbackThanks);
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    }
  };

  /* ─── Panel ─── */
  const openFile = async (artifact: string) => {
    if (panel?.kind === "file" && panel.artifact !== artifact && !(await confirmLeaveFileEdit())) return;
    setPanel({ kind: "file", artifact, ctxOff: panel?.kind === "file" && panel.artifact === artifact ? panel.ctxOff : false });
  };
  const closePanel = useCallback(async () => {
    if (panel && !(await confirmLeaveFileEdit())) return;
    setPanel(null);
    document.querySelector<HTMLTextAreaElement>("#chat-input")?.focus();
  }, [panel]);

  /* A quiz the streaming answer starts opens beside the thread as it is written — once, and never over a panel the
     person has open. Later its card leads to its page. */
  const made = useArtifact(liveArtifacts.split("\n").at(-1) || null).data;
  const openedQuiz = useRef("");
  useEffect(() => {
    const quiz = made?.kind === "QUIZ" && made.state === "GENERATING" && !made.revision ? made.name : undefined;
    if (!quiz || openedQuiz.current === quiz) return;
    openedQuiz.current = quiz;
    setPanel((open) => open ?? { kind: "quiz", artifact: quiz });
  }, [made]);

  /* The quiz being written here: the one beside the thread, else the last this conversation made. The message box stops
     it, as it stops an answer (preview `composerHtml` `making`). */
  const lastMade = useMemo(() => (messages.data ?? []).filter((m) => m.role === "ASSISTANT").at(-1)?.artifacts?.at(-1), [messages.data]);
  const quiz = useArtifact(panel?.kind === "quiz" ? panel.artifact : liveArtifacts.split("\n").at(-1) || lastMade || null).data;
  const { stop: stopQuiz } = useStopWork(quiz?.kind === "QUIZ" ? quiz : undefined);
  /** Started by the answer still being written: stopping that answer stops the quiz too. */
  const stopBoth = !!quiz?.name && liveArtifacts.split("\n").includes(quiz.name);

  /* Escape: edit → panel (preview `esc-page`). */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("[role=dialog], [role=menu], [role=listbox]")) return;
      if (editing) setEditing(null);
      else if (panel) void closePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, panel, closePanel]);

  const onScopeChange = async (next: ConversationScope) => {
    try {
      const updated = await updateConversation(ws, id, { scope: next }, ["scope"]);
      queryClient.setQueryData(chatKeys.conversation(ws, id), updated);
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    }
  };

  /* ─── Chrome: the title is the top row's H1, Share and ⋯ its actions; the thread starts right under it. ─── */
  const space = scope.spaces?.[0] ? ((spaces.data ?? []).find((s) => s.name === scope.spaces![0]) ?? null) : null;
  const crumbs: Crumb[] = space
    ? [{ label: msg.nav.spaces, href: "/spaces" }, { label: space.displayName, href: `/space/${resourceId(space.name)}` }]
    : project
      ? [{ label: msg.nav.projects, href: "/projects" }, { label: project.displayName, href: `/project/${project.id}` }]
      : [];

  /* Row and composer handlers keep one identity for the page's life, so memoized rows and the composer skip this
     page's renders; each call reaches the latest render's state through `latest`. */
  const latest = useRef<{ rows: ThreadRow[]; stored: ReadonlyMap<string, Message>; openFile: typeof openFile; onRetry: typeof onRetry; onFeedback: typeof onFeedback; onEditSave: typeof onEditSave; sendDraft: typeof sendDraft; send: typeof send; onScopeChange: typeof onScopeChange; stopQuiz: typeof stopQuiz; stopBoth: boolean } | null>(null);
  useLayoutEffect(() => {
    latest.current = { rows, stored: storedByName, openFile, onRetry, onFeedback, onEditSave, sendDraft, send, onScopeChange, stopQuiz, stopBoth };
  });
  const rowHandlers = useMemo(
    () => ({
      /* A citation opens the shared document preview on the cited blocks (preview `chat.js` → `X.openCitation`); a marker on what was cited at it. */
      cite: (n: number, answer: AnswerView, marker?: AnswerMarker) => openAnswerCitation(answer.sources, n, id, marker),
      openFile: (artifact: string) => void latest.current?.openFile(artifact),
      retry: (answer: AnswerView, mode: RetryMode) => void latest.current?.onRetry(answer, mode),
      feedback: (message: string, rating: "HELPFUL" | "UNHELPFUL" | null, reason?: string) => void latest.current?.onFeedback(message, rating, reason),
      cancelEdit: () => setEditing(null),
      openSource: (source: FoundSource) => openFoundSource(source, id),
      saveEdit: (key: string, text: string) => {
        const now = latest.current;
        const index = now ? now.rows.findIndex((r) => r.kind === "user" && r.key === key) : -1;
        const row = now?.rows[index];
        if (!now || row?.kind !== "user") return;
        void now.onEditSave(row.message ? now.stored.get(row.message) : undefined, text, index, row.files);
      },
      send: (message: string) => latest.current?.sendDraft(message),
      /* A stopped answer goes on in a new turn; the assistant reads what was written (conversation_loop.md "Stopping"). */
      continueAnswer: () => void latest.current?.send({ message: textOf(chatText).thread.continueMessage }),
      scope: (next: ConversationScope) => void latest.current?.onScopeChange(next),
      stop: () => {
        if (latest.current?.stopBoth) latest.current.stopQuiz?.();
        stopTurn(id);
      },
      stopQuiz: () => latest.current?.stopQuiz?.(),
    }),
    [id],
  );

  /* Editing a file: an "Editing …" chip (removable) in the composer and quick changes above it (preview `ctxChip`, `quickAsks`). */
  const targetName = target ? fileNameOf(target) : "";
  const editingChip = useMemo(
    () =>
      target ? (
        <Tip content={t.thread.editingTip}>
          <span className="wk-chip wk-chip--ctx">
            <FileIcon size="sm" mime={target.mimeType} name={targetName} />
            <span className="wk-chip__meta">{t.thread.editing}</span>
            <span className="wk-chip__name truncate" translate="no">
              {targetName}
            </span>
            <Tooltip>
              <button type="button" className="wk-chip__x" aria-label={t.thread.stopEditing({ name: targetName })} onClick={() => setPanel((p) => (p ? { ...p, ctxOff: true } : p))}>
                <XIcon className="i i-xs" aria-hidden />
              </button>
              <Tooltip.Content>{t.thread.askOther}</Tooltip.Content>
            </Tooltip>
          </span>
        </Tip>
      ) : null,
    [target, targetName, t],
  );

  const unavailable = conversation.error instanceof ApiError && conversation.error.isNotFound;
  if (unavailable || conv?.deleteTime) {
    return (
      <div className="page">
        <PageChrome title={msg.nav.notFound} />
        <EmptyState
          icon={MessageIcon}
          title={t.thread.unavailableTitle}
          description={t.thread.unavailableDescription}
          actions={
            <Button variant="primary" onPress={() => router.push("/chat")}>
              <MessageIcon className="i" aria-hidden />
              {msg.nav.newChat}
            </Button>
          }
        />
      </div>
    );
  }

  const shareButton = (
    <Button variant="ghost" size="sm" onPress={() => setSharing(true)}>
      {share ? <UsersIcon className="i" aria-hidden /> : <ShareIcon className="i" aria-hidden />}
      {share ? t.thread.shared : t.thread.share}
    </Button>
  );

  const quick = target && !streamingHere ? Object.values(isSheetView(fileViewOf(target.mimeType)) ? t.thread.quickSheet : t.thread.quickDoc) : [];
  const activeArtifact = panel?.kind === "file" ? panel.artifact : null;

  const renderRow = (row: ThreadRow) => {
    if (row.kind === "user") {
      const stored = row.message ? storedByName.get(row.message) : undefined;
      return (
        <UserMessage
          key={row.key}
          id={row.key}
          text={row.text}
          files={row.files}
          canEdit={!!stored && !busy}
          editing={editing === row.key}
          onEdit={setEditing}
          onCancel={rowHandlers.cancelEdit}
          onSave={rowHandlers.saveEdit}
        />
      );
    }
    if (row.kind === "unanswered") {
      return (
        <div key={row.key} className="chat-stopped">
          <span>{t.thread.unanswered}</span>
          <Button variant="ghost" size="sm" isDisabled={busy} onPress={() => send({ message: row.text, replaceFromMessage: row.question })}>
            <RetryIcon className="i" aria-hidden />
            {t.thread.answerNow}
          </Button>
        </div>
      );
    }
    const last = rows[rows.length - 1];
    const shared = {
      title,
      showSteps,
      busy,
      scoped,
      activeCite: null,
      activeArtifact,
      revised,
      onCite: rowHandlers.cite,
      onOpenArtifact: rowHandlers.openFile,
      onRetry: rowHandlers.retry,
      // Only the latest answer offers Continue.
      onContinue: row === last ? rowHandlers.continueAnswer : undefined,
      latest: row === last,
      onFeedback: rowHandlers.feedback,
      onFeedbackComment: setCommentFor,
      onOpenSource: rowHandlers.openSource,
    };
    if (row.kind === "live") return <ThreadAnswer key={row.key} conversation={id} question={row.question} {...shared} />;
    return <ThreadAnswer key={row.answer.key} answer={row.answer} {...shared} />;
  };

  return (
    <div className="split chat-split">
      <PageChrome
        title={conv ? title : undefined}
        extra={
          modeTitle ? (
            <span className="chat-mode-chip" translate="no">
              {modeTitle}
            </span>
          ) : undefined
        }
        crumbs={crumbs}
        actions={
          conv ? (
            <span className="chat-top-actions">
              {share ? (
                <Tooltip>
                  {shareButton}
                  <Tooltip.Content>{share.audience === "PUBLIC" ? shareText.openToAnyone : shareText.openToInvited}</Tooltip.Content>
                </Tooltip>
              ) : (
                shareButton
              )}
              <ConversationMenu conversation={conv} />
            </span>
          ) : null
        }
      />
      <div className="split__main chat-main chat-drop" {...drop.dropProps}>
        {drop.overlay}
        <div className="chat-scroll" id="chat-scroll" ref={scroller}>
          {loading ? (
            <ThreadSkeleton />
          ) : error ? (
            <div className="chat-thread">
              <ErrorState error={error} onRetry={() => void Promise.all([conversation.refetch(), messages.refetch()])} />
            </div>
          ) : (
            <div className={clsx("chat-thread", appear)}>
              {turns.map((turn, i) => (
                <div key={turn.key} className={clsx("chat-turn", pinned && i === turns.length - 1 && "is-pinned")}>
                  {turn.rows.map(renderRow)}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="chat-dock" ref={dock}>
          <div className="chat-dock__inner">
            {quick.length && target ? (
              <div className="wk-quick" role="group" aria-label={t.thread.quickLabel({ name: targetName })}>
                {quick.map((q) => (
                  <Button key={q} variant="tertiary" size="sm" onPress={() => askChanges(q, target)}>
                    {q}
                  </Button>
                ))}
              </div>
            ) : null}
            <Composer
              draftKey={id}
              attachments={files}
              scope={scope}
              onScopeChange={rowHandlers.scope}
              placeholder={target ? t.thread.askForChanges({ name: targetName }) : t.thread.followUp}
              onSend={rowHandlers.send}
              streaming={streamingHere}
              onStop={rowHandlers.stop}
              onStopWork={stopQuiz ? rowHandlers.stopQuiz : undefined}
              chips={editingChip}
              hideScope={!!target}
            />
          </div>
        </div>
      </div>
      {/* A passage of the conversation is asked about in it. */}
      <SelectionToolbar within=".chat-thread .chat-answer, .chat-thread .chat-bubble" onAsk={(passage) => quotePassage(id, passage)} />
      {panel?.kind === "file" ? <FilePanel key={panel.artifact} artifact={panel.artifact} onClose={() => setPanel(null)} /> : null}
      {panel?.kind === "quiz" ? <QuizPanel key={panel.artifact} artifact={panel.artifact} onClose={() => void closePanel()} /> : null}
      {conv?.name && sharingOpened ? <ShareDialog target={conv.name} title={title} isOpen={sharing} onClose={() => setSharing(false)} /> : null}
      <ProjectDialogs />
      {feedbackOpened ? (
        <FeedbackDialog
          isOpen={!!commentFor}
          question={rows.flatMap((r) => (r.kind === "answer" && r.answer.message === commentFor ? [r.answer.questionText] : []))[0] ?? (live?.message === commentFor ? live?.question : undefined)}
          onClose={() => setCommentFor(null)}
          onSubmit={(comment) => (commentFor ? onFeedback(commentFor, "UNHELPFUL", undefined, comment) : Promise.resolve())}
        />
      ) : null}
    </div>
  );
}
