"use client";

import { Button, Skeleton, Tooltip } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { MessageSquare, RotateCcw, Share, Users, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useShowWorkSteps } from "@/components/shell/preferences";
import { PageChrome, type Crumb } from "@/components/shell/page-chrome";
import { confirm } from "@/components/ui/Confirm";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { FileIcon } from "@/components/ui/FileIcon";
import { Tip } from "@/components/ui/Tip";
import { toast } from "@/components/ui/Toast";
import { ApiError, errorMessage, resourceId } from "@/lib/api/client";
import { useMessages as useCatalogMessages } from "@/lib/i18n";
import { useOpened } from "@/lib/lazy";
import { useWorkspace } from "@/lib/workspace";
import { confirmLeaveFileEdit, fileNameOf, fileViewOf, revisionNumber, showNewVersion, startRevising, useArtifact, useComposerFiles, useFileDrop, useRevising, type Artifact } from "@/modules/artifacts";
import { isSheetView } from "@/modules/artifacts/model";
import { ConversationMenu, useConversationProject } from "@/modules/projects";
import { useMySpaces } from "@/modules/spaces";

import { chatKeys, submitFeedback, updateConversation, type ConversationScope, type Message } from "../api";
import { useConversation, useMessages, useShareSummary } from "../queries";
import { openAnswerCitation, openFoundSource } from "../open";
import { dismissTurn, sendTurn, sentFiles, stopTurn, useLiveShape, useStreamingConversation, type AnswerAttempt, type SentFile } from "../runtime";
import { buildThread, RETRY_MODIFIER, type AnswerView, type ThreadRow } from "../thread";
import type { FoundSource, Turn } from "../turn";
import { Composer, setDraft } from "./Composer";
import { SharedThread } from "./SharedThread";
import { ThreadAnswer, UserMessage, type RetryMode } from "./ThreadMessages";

/* The file panel and dialogs load on first open; the thread's first paint needs none of them. */
const FilePanel = dynamic(() => import("@/modules/artifacts/components/FilePanel").then((m) => m.FilePanel), { ssr: false });
const FeedbackDialog = dynamic(() => import("./FeedbackDialog").then((m) => m.FeedbackDialog), { ssr: false });
const ShareConversationDialog = dynamic(() => import("./ShareConversationDialog").then((m) => m.ShareConversationDialog), { ssr: false });
const ProjectDialogs = dynamic(() => import("@/modules/projects/components/ProjectDialogs").then((m) => m.ProjectDialogs), { ssr: false });

/**
 * The side panel is only ever a generated file: citations open the shared document preview. While it is open the
 * thread composer edits that file, unless its "Editing" chip was removed (`ctxOff`).
 */
type Panel = { kind: "file"; artifact: string; ctxOff?: boolean };

/** Suggested changes for the open file (preview `quickAsks`). */
const QUICK_SHEET = ["Sắp xếp theo số tiền lớn nhất", "Thêm hàng tổng", "Thêm cột trạng thái"];
const QUICK_DOC = ["Rút gọn", "Giọng trang trọng hơn", "Thêm bảng tóm tắt nhanh"];

const RETRY_SUFFIX: Record<RetryMode, string> = { again: "", all: "", ...RETRY_MODIFIER };
/** What Continue sends after a stopped answer (preview `chat-continue`). */
const CONTINUE_MESSAGE = "Tiếp tục";
/** Space above a question brought to the top of the thread (`--pin-gap` in chat.css). */
const PIN_GAP = 16;
const NO_SCOPE: ConversationScope = {};

function ThreadSkeleton() {
  return (
    <div className="chat-thread" aria-busy="true" aria-label="Đang tải">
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
 * composer, and the side panel (a generated file).
 */
export function ChatThread({ id }: { id: string }) {
  const msg = useCatalogMessages();
  const { id: ws, memberId } = useWorkspace();
  const router = useRouter();
  const queryClient = useQueryClient();
  const conversation = useConversation(id);
  const messages = useMessages(id);
  const live = useLiveShape(id);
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
  const title = conv?.displayName || "Trò chuyện mới";
  const scope = conv?.scope ?? NO_SCOPE;
  const scoped = !!(scope.collections?.length || scope.spaces?.length);
  const turns = useMemo(() => buildThread(messages.data ?? [], live), [messages.data, live]);
  const rows = useMemo(() => turns.flatMap((t) => t.rows), [turns]);
  const storedByName = useMemo(() => new Map((messages.data ?? []).map((m) => [m.name ?? "", m])), [messages.data]);
  const streamingHere = streamingIn === id;
  const busy = !!streamingIn;
  const error = conversation.error ?? messages.error;
  const loading = conversation.isPending || (messages.isPending && !live);
  // Someone else's conversation opens here only through a live share that includes you: read-only (SharedThread).
  // `me` = the membership hasn't resolved to an ID: never treat your own conversation as someone else's.
  const readOnly = !!conv?.owner && memberId !== "me" && resourceId(conv.owner) !== memberId;
  const shareSummary = useShareSummary(id, { enabled: !!conv && !readOnly });

  /* The file the composer edits: the open panel's file, unless its chip was removed (preview `editTarget`). */
  const target = useArtifact(panel && !panel.ctxOff ? panel.artifact : null).data ?? null;
  const revising = useRevising(target?.name ?? "");
  /* Asking for changes is a turn of this conversation that writes the file's next version (`editArtifact`). */
  const askChanges = (instructions: string, file: Artifact) => {
    const artifact = file.name ?? "";
    if (revising) {
      toast(`Hãy chờ phiên bản ${revising} của ${fileNameOf(file)} hoàn tất.`, { tone: "accent" });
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
        toast(streamingIn === id ? "Hãy chờ câu trả lời này hoàn tất hoặc dừng nó." : "Một câu trả lời khác vẫn đang được viết. Hãy chờ hoặc dừng câu trả lời đó.", { tone: "accent" });
        return false;
      }
      dismissTurn(id);
      scrolling.current.pin = true;
      setPinned(true);
      return sendTurn(queryClient, { workspace: ws, conversation: id, ...input });
    },
    [streamingIn, id, queryClient, ws],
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
        ? [{ message: answer.message, text: answer.text, sources: answer.sources, artifacts: answer.artifacts, state: answer.state, rating: answer.rating }]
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
        title: "Sửa và gửi lại?",
        description: `${later === 1 ? "tin nhắn sau" : `${later} tin nhắn sau`} trong cuộc trò chuyện này sẽ bị gỡ. Các tệp do trợ lý tạo vẫn được giữ lại.`,
        confirmLabel: "Sửa và gửi lại",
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
      if (rating) toast("Cảm ơn — phản hồi của bạn sẽ được gửi đến quản trị viên không gian làm việc");
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    }
  };

  /* ─── Panel ─── */
  const openFile = async (artifact: string) => {
    if (panel?.kind === "file" && panel.artifact !== artifact && !(await confirmLeaveFileEdit())) return;
    setPanel({ kind: "file", artifact, ctxOff: panel?.artifact === artifact ? panel.ctxOff : false });
  };
  const closePanel = useCallback(async () => {
    if (panel?.kind === "file" && !(await confirmLeaveFileEdit())) return;
    setPanel(null);
    document.querySelector<HTMLTextAreaElement>("#chat-input")?.focus();
  }, [panel]);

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
  const latest = useRef<{ rows: ThreadRow[]; stored: ReadonlyMap<string, Message>; openFile: typeof openFile; onRetry: typeof onRetry; onFeedback: typeof onFeedback; onEditSave: typeof onEditSave; sendDraft: typeof sendDraft; send: typeof send; onScopeChange: typeof onScopeChange } | null>(null);
  useLayoutEffect(() => {
    latest.current = { rows, stored: storedByName, openFile, onRetry, onFeedback, onEditSave, sendDraft, send, onScopeChange };
  });
  const rowHandlers = useMemo(
    () => ({
      /* A citation opens the shared document preview on the cited blocks (preview `chat.js` → `X.openCitation`). */
      cite: (n: number, answer: AnswerView) => openAnswerCitation(answer.sources, n, id),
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
      continueAnswer: () => void latest.current?.send({ message: CONTINUE_MESSAGE }),
      scope: (next: ConversationScope) => void latest.current?.onScopeChange(next),
      stop: () => stopTurn(id),
    }),
    [id],
  );

  /* Editing a file: an "Editing …" chip (removable) in the composer and quick changes above it (preview `ctxChip`, `quickAsks`). */
  const targetName = target ? fileNameOf(target) : "";
  const editingChip = useMemo(
    () =>
      target ? (
        <Tip content="Tin nhắn của bạn yêu cầu chỉnh sửa tệp này">
          <span className="wk-chip wk-chip--ctx">
            <FileIcon size="sm" mime={target.mimeType} name={targetName} />
            <span className="wk-chip__meta">Đang chỉnh sửa</span>
            <span className="wk-chip__name truncate" translate="no">
              {targetName}
            </span>
            <Tooltip>
              <button type="button" className="wk-chip__x" aria-label={`Ngừng chỉnh sửa ${targetName}`} onClick={() => setPanel((p) => (p ? { ...p, ctxOff: true } : p))}>
                <X className="i i-xs" aria-hidden />
              </button>
              <Tooltip.Content>Hỏi về nội dung khác</Tooltip.Content>
            </Tooltip>
          </span>
        </Tip>
      ) : null,
    [target, targetName],
  );

  const unavailable = conversation.error instanceof ApiError && conversation.error.isNotFound;
  if (unavailable || conv?.deleteTime) {
    return (
      <div className="page">
        <PageChrome title="Không tìm thấy" />
        <EmptyState
          icon={MessageSquare}
          title="Cuộc trò chuyện này không khả dụng"
          description="Có thể nó đã bị xóa hoặc thuộc về người khác."
          actions={
            <Button variant="primary" onPress={() => router.push("/chat")}>
              <MessageSquare className="i" aria-hidden />
              Trò chuyện mới
            </Button>
          }
        />
      </div>
    );
  }
  if (conv && readOnly) {
    return (
      <SharedThread
        conversation={conv}
        messages={messages.data}
        title={title}
        loading={<ThreadSkeleton />}
        error={messages.error ? <ErrorState error={messages.error} onRetry={() => void messages.refetch()} /> : null}
      />
    );
  }

  const shareButton = (
    <Button variant="ghost" size="sm" onPress={() => setSharing(true)}>
      {shareSummary ? <Users className="i" aria-hidden /> : <Share className="i" aria-hidden />}
      {shareSummary ? "Đã chia sẻ" : "Chia sẻ"}
    </Button>
  );

  const quick = target && !streamingHere ? (isSheetView(fileViewOf(target.mimeType)) ? QUICK_SHEET : QUICK_DOC) : [];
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
          <span>Câu hỏi này chưa được trả lời.</span>
          <Button variant="ghost" size="sm" isDisabled={busy} onPress={() => send({ message: row.text, replaceFromMessage: row.question })}>
            <RotateCcw className="i" aria-hidden />
            Trả lời ngay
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
        crumbs={crumbs}
        actions={
          conv ? (
            <span className="chat-top-actions">
              {shareSummary ? (
                <Tooltip>
                  {shareButton}
                  <Tooltip.Content>{shareSummary}</Tooltip.Content>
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
            <div className="chat-thread">
              {turns.map((turn, i) => (
                <div key={turn.key} className={clsx("chat-turn", pinned && i === turns.length - 1 && "is-pinned")}>
                  {turn.rows.map(renderRow)}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="chat-dock">
          <div className="chat-dock__inner">
            {quick.length && target ? (
              <div className="wk-quick" role="group" aria-label={`Gợi ý chỉnh sửa ${targetName}`}>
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
              placeholder={target ? `Yêu cầu chỉnh sửa ${targetName}` : "Hỏi tiếp"}
              onSend={rowHandlers.send}
              streaming={streamingHere}
              onStop={rowHandlers.stop}
              chips={editingChip}
              hideScope={!!target}
            />
          </div>
        </div>
      </div>
      {panel?.kind === "file" ? <FilePanel key={panel.artifact} artifact={panel.artifact} onClose={() => setPanel(null)} /> : null}
      {conv && sharingOpened ? (
        <ShareConversationDialog
          conversation={id}
          title={title}
          questions={rows.filter((r) => r.kind === "user").length}
          updated={conv.lastMessageTime || conv.updateTime}
          isOpen={sharing}
          onClose={() => setSharing(false)}
        />
      ) : null}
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
