"use client";

import { Button, Dropdown, Header, Label, Separator, TextArea } from "@heroui/react";
import clsx from "clsx";
import { memo, useEffect, useMemo, useRef, useState, type Key } from "react";

import { Callout } from "@/components/ui/Callout";
import { FileIcon } from "@/components/ui/FileIcon";
import { IconButton } from "@/components/ui/IconButton";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  HistoryIcon,
  LayersIcon,
  ListIcon,
  LockIcon,
  MoreIcon,
  PencilIcon,
  PlayIcon,
  RetryIcon,
  SlidersIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  XIcon,
} from "@/components/ui/icons";
import { Tip } from "@/components/ui/Tip";
import { chatText } from "@/i18n/messages/chat";
import { rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { ArtifactCards, AttachmentCard } from "@/modules/artifacts";
import { locationLabel } from "@/modules/knowledge/content/reference";
import { useItem } from "@/modules/knowledge/queries";

import type { Message } from "../api";
import { answerFreshness, type Freshness } from "../citations";
import { copyRich, copyText, downloadPdf, downloadWord } from "../download";
import { useLiveTurn, type SentFile } from "../runtime";
import { liveAnswer, type AnswerView } from "../thread";
import type { AnswerMarker, AnswerSource, FoundSource } from "../turn";
import { aiLimitText } from "../quota";
import { AnswerMarkdown } from "./AnswerMarkdown";
import { AnswerFlow } from "./AnswerFlow";

/* ═══════════════ Question ═══════════════ */

export interface UserMessageProps {
  id: string;
  text: string;
  files: readonly SentFile[];
  /** Editing is offered for stored questions while nothing streams. */
  canEdit: boolean;
  editing: boolean;
  onEdit: (id: string) => void;
  onCancel: () => void;
  onSave: (id: string, text: string) => void;
}

/** A question. Memoized: while an answer streams, the questions above it don't re-render. */
export const UserMessage = memo(function UserMessage({ id, text, files, canEdit, editing, onEdit, onCancel, onSave }: UserMessageProps) {
  const t = useMessages(chatText);
  const [draft, setDraft] = useState(text);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!editing) return;
    setDraft(text);
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, [editing, text]);

  const filesRow = files.length ? (
    <div className="chat-user__files">
      {files.map((f, i) => (
        <AttachmentCard key={`${f.item ?? f.name}-${i}`} file={f} />
      ))}
    </div>
  ) : null;

  if (editing) {
    return (
      <div className="chat-msg chat-msg--user" id={`msg-${id}`}>
        <div className="chat-edit">
          {filesRow}
          <TextArea
            ref={input}
            id="chat-edit-in"
            rows={3}
            aria-label={t.message.editLabel}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onCancel();
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (draft.trim()) onSave(id, draft.trim());
              }
            }}
          />
          <div className="row gap-8">
            <span className="grow t-xs muted">{t.message.editNote}</span>
            <Button size="sm" variant="ghost" onPress={onCancel}>
              {t.common.cancel}
            </Button>
            <Button size="sm" variant="primary" isDisabled={!draft.trim()} onPress={() => onSave(id, draft.trim())}>
              {t.common.send}
            </Button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="chat-msg chat-msg--user" id={`msg-${id}`}>
      <div className="chat-user">
        {filesRow}
        <div className="chat-bubble" translate="no">
          {text}
        </div>
        <div className="chat-user__actions">
          <IconButton icon={CopyIcon} tip={t.common.copy} size="sm" onPress={() => void copyText(text)} />
          {canEdit ? <IconButton icon={PencilIcon} tip={t.message.edit} size="sm" onPress={() => onEdit(id)} /> : null}
        </div>
      </div>
    </div>
  );
});

/* ═══════════════ Answer ═══════════════ */

export type RetryMode = "again" | "detail" | "shorter" | "all";

/** Bad answer reasons, in menu order; the one picked is sent with the feedback as shown. */
const REASONS = ["inaccurate", "missing", "wrongSource", "offTopic"] as const;

export interface AnswerProps {
  answer: AnswerView;
  /** Conversation title (downloads). */
  title: string;
  showSteps: boolean;
  /** Another answer is streaming (retry is blocked). */
  busy: boolean;
  /** The conversation searches a narrowed scope ("Search all knowledge"). */
  scoped: boolean;
  /** The source the panel shows, when it shows one of this answer. */
  activeCite: number | null;
  activeArtifact: string | null;
  /** Work this conversation changed after making it (linked by more than one answer): its cards say Updating, then
   *  when it changed. */
  revised?: ReadonlySet<string>;
  /** A marker (or a source chip, without `marker`) was pressed: open what it cites. */
  onCite: (n: number, answer: AnswerView, marker?: AnswerMarker) => void;
  onOpenArtifact: (artifact: string) => void;
  onRetry: (answer: AnswerView, mode: RetryMode) => void;
  /** Set on the latest answer only: a stopped answer goes on in a new turn that reads what was written. */
  onContinue?: () => void;
  /** The conversation's latest answer (default): once a newer one comes, what this one still folds folds at once. */
  latest?: boolean;
  onFeedback: (message: string, rating: "HELPFUL" | "UNHELPFUL" | null, reason?: string) => void;
  onFeedbackComment: (message: string) => void;
  /** A document a step found (opens the preview at its best match). */
  onOpenSource: (source: FoundSource) => void;
}

interface Shown {
  message?: string;
  text: string;
  sources: AnswerView["sources"];
  markers: AnswerView["markers"];
  artifacts: string[];
  state: AnswerView["state"];
  rating?: "HELPFUL" | "UNHELPFUL";
  reason?: string;
}

/** One answer (preview `aiInner`): steps, text with markers, states, files, sources, actions. Memoized: settled answers
 *  skip the per-frame renders of the one that streams. */
const Answer = memo(function Answer(props: AnswerProps) {
  const { answer, title, showSteps, busy, scoped, activeCite, activeArtifact, revised, onCite, onOpenArtifact, onRetry, onContinue, onFeedback, onFeedbackComment, onOpenSource, latest } = props;
  const t = useMessages(chatText);
  const { workspace } = useWorkspace();
  const attempts: Shown[] = [...answer.earlier, answer];
  const [index, setIndex] = useState(attempts.length - 1);
  useEffect(() => setIndex(attempts.length - 1), [attempts.length]);
  const shown = attempts[Math.min(index, attempts.length - 1)]!;
  const freshness = answerFreshness(attempts, Math.min(index, attempts.length - 1));
  const answerRef = useRef<HTMLDivElement>(null);
  const streaming = shown.state === "streaming";
  const visible = shown.sources.filter((s) => s.available);
  // Each cited document's source numbers, so the cards in the flow and the answer point at each other.
  const cited = useMemo(() => new Map(shown.sources.filter((s) => s.available).map((s) => [s.item, [s.n, ...(s.aliases ?? [])]])), [shown.sources]);
  const askAll = t.message.askAll({ name: workspace.displayName });

  // Built only from knowledge this person can't read: show nothing of it.
  if (shown.sources.length && !visible.length && !streaming) {
    return (
      <div className="chat-msg chat-msg--ai" id={`msg-${answer.key}`}>
        <Callout
          icon={LockIcon}
          title={t.message.noAccessTitle}
          description={t.message.noAccessDescription}
          actions={
            <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => onRetry(answer, "all")}>
              <RetryIcon className="i" aria-hidden />
              {t.message.askWithAccess}
            </Button>
          }
        />
      </div>
    );
  }

  const fileWork = answer.flow.some((e) => e.kind === "step" && e.step.bad);
  const settled = shown.state === "COMPLETED";
  const cite = (n: number, marker?: AnswerMarker) => onCite(n, { ...answer, sources: shown.sources, markers: shown.markers }, marker);
  /** The answer as rendered (not the notes before it). */
  const answerNode = () => [...(answerRef.current?.querySelectorAll<HTMLElement>(".chat-answer:not(.chat-answer--note)") ?? [])].at(-1) ?? null;

  /** One Copy: the answer as formatted text with Markdown as its plain flavour; markers of sources you can't open are dropped. */
  const copy = () => {
    const open = new Set(visible.flatMap((s) => [s.n, ...(s.aliases ?? [])]));
    const markdown = shown.text.replace(/\s?\[(\d+)\]/g, (m, n: string) => (open.has(Number(n)) ? m : ""));
    void copyRich(markdown, answerNode()?.innerHTML ?? null);
  };

  const message = shown.message;
  const downMenu = (
    <Dropdown>
      <IconButton icon={ThumbsDownIcon} tip={t.message.badAnswer} size="sm" className={clsx(shown.rating === "UNHELPFUL" && "is-pressed")} />
      <Dropdown.Popover placement="bottom start">
        <Dropdown.Menu
          aria-label={t.message.whatsWrong}
          onAction={(key: Key) => {
            if (!message) return;
            const k = String(key);
            if (k === "other") onFeedbackComment(message);
            else if (k === "remove") onFeedback(message, null);
            else onFeedback(message, "UNHELPFUL", k);
          }}
        >
          <Dropdown.Section>
            <Header>{t.message.whatsWrong}</Header>
            {REASONS.map((r) => (
              <Dropdown.Item key={r} id={t.message.reasons[r]} textValue={t.message.reasons[r]}>
                <Label>{t.message.reasons[r]}</Label>
              </Dropdown.Item>
            ))}
            <Dropdown.Item id="other" textValue={t.message.otherReason}>
              <PencilIcon className="i" aria-hidden />
              <Label>{t.message.otherReason}</Label>
            </Dropdown.Item>
          </Dropdown.Section>
          {shown.rating === "UNHELPFUL" ? (
            <Dropdown.Section>
              <Separator />
              <Dropdown.Item id="remove" textValue={t.message.removeFeedback}>
                <XIcon className="i" aria-hidden />
                <Label>{t.message.removeFeedback}</Label>
              </Dropdown.Item>
            </Dropdown.Section>
          ) : null}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );

  const moreMenu = (
    <Dropdown>
      <IconButton icon={MoreIcon} tip={t.message.more} size="sm" />
      <Dropdown.Popover placement="bottom start">
        <Dropdown.Menu
          aria-label={t.message.more}
          disabledKeys={busy ? ["detail", "shorter", "all"] : []}
          onAction={(key: Key) => {
            if (key === "detail" || key === "shorter" || key === "all") onRetry(answer, key);
            if (key === "word") downloadWord(title, answerNode(), shown.text, shown.sources);
            if (key === "pdf") downloadPdf(title, shown.text, shown.sources);
          }}
        >
          <Dropdown.Section>
            <Header>{t.message.rewrite}</Header>
            <Dropdown.Item id="detail" textValue={t.message.moreDetail}>
              <ListIcon className="i" aria-hidden />
              <Label>{t.message.moreDetail}</Label>
            </Dropdown.Item>
            <Dropdown.Item id="shorter" textValue={t.message.shorter}>
              <SlidersIcon className="i" aria-hidden />
              <Label>{t.message.shorter}</Label>
            </Dropdown.Item>
            {scoped ? (
              <Dropdown.Item id="all" textValue={askAll}>
                <LayersIcon className="i" aria-hidden />
                <Label>{askAll}</Label>
              </Dropdown.Item>
            ) : null}
          </Dropdown.Section>
          <Separator />
          <Dropdown.Section>
            <Header>{t.message.download}</Header>
            <Dropdown.Item id="word" textValue={t.message.wordDocument}>
              <DownloadIcon className="i" aria-hidden />
              <Label className="grow">{t.message.wordDocument}</Label>
              <span className="menu-item__meta">.doc</span>
            </Dropdown.Item>
            <Dropdown.Item id="pdf" textValue="PDF">
              <DownloadIcon className="i" aria-hidden />
              <Label className="grow">PDF</Label>
              <span className="menu-item__meta">.pdf</span>
            </Dropdown.Item>
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );

  return (
    <div className="chat-msg chat-msg--ai" id={`msg-${answer.key}`} ref={answerRef}>
      <FreshnessNotice freshness={freshness} busy={busy} onUpdate={() => onRetry(answer, "again")} onLatest={() => setIndex(attempts.length - 1)} onPrevious={() => setIndex(attempts.length - 2)} />
      {index === attempts.length - 1 ? (
        <AnswerFlow flow={answer.flow} text={shown.text} sources={shown.sources} markers={shown.markers} state={shown.state} show={showSteps} files={shown.artifacts.length > 0} latest={latest} cited={cited} activeCite={activeCite} onCite={cite} onOpenSource={onOpenSource} />
      ) : shown.text ? (
        <AnswerMarkdown text={shown.text} sources={shown.sources} markers={shown.markers} activeN={activeCite} onCite={cite} />
      ) : null}
      {shown.state === "INTERRUPTED" ? (
        // Quiet status and one action (preview `chat-stopped`): Continue when this is the latest answer and has text,
        // Retry (write it again from the start) beside it as an icon; otherwise Retry alone.
        <div className="chat-stopped">
          <span>{t.message.stopped}</span>
          {onContinue && shown.text && index === attempts.length - 1 ? (
            <>
              <Button variant="secondary" size="sm" isDisabled={busy} onPress={onContinue}>
                <PlayIcon className="i" aria-hidden />
                {t.message.continue}
              </Button>
              <IconButton icon={RetryIcon} tip={t.common.retry} size="sm" isDisabled={busy} onPress={() => onRetry(answer, "again")} />
            </>
          ) : (
            <Button variant="ghost" size="sm" isDisabled={busy} onPress={() => onRetry(answer, "again")}>
              <RetryIcon className="i" aria-hidden />
              {t.common.retry}
            </Button>
          )}
        </div>
      ) : null}
      {shown.state === "FAILED" ? (
        <div className="mt-12">
          <Callout
            tone="danger"
            title={fileWork ? t.message.fileStopped : t.message.answerStopped}
            description={answer.refused && answer.error ? answer.error : (aiLimitText(answer.cause) ?? (fileWork ? t.message.fileStoppedHint : t.message.answerStoppedHint))}
            actions={
              <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => onRetry(answer, "again")}>
                <RetryIcon className="i" aria-hidden />
                {t.common.retry}
              </Button>
            }
          />
        </div>
      ) : null}
      {settled && visible.length < shown.sources.length ? (
        <p className="chat-hint">
          <LockIcon className="i i-xs" aria-hidden />
          <span>{t.message.moreWithAccess}</span>
        </p>
      ) : null}
      {!streaming ? <ArtifactCards artifacts={shown.artifacts} activeArtifact={activeArtifact} revised={revised} onOpen={onOpenArtifact} /> : null}
      {!streaming && visible.length ? (
        <div className="chat-sources" role="group" aria-label={t.message.sources}>
          {visible.map((s) => (
            <SourceChip key={s.n} source={s} active={activeCite === s.n} onPress={() => cite(s.n)} />
          ))}
        </div>
      ) : null}
      {settled && message ? (
        <div className="chat-actions">
          {attempts.length > 1 ? (
            <span className="chat-pager">
              <IconButton icon={ChevronLeftIcon} tip={t.message.previous} size="sm" isDisabled={index === 0 || busy} onPress={() => setIndex(index - 1)} />
              <span className="t-xs num">
                {index + 1}/{attempts.length}
              </span>
              <IconButton icon={ChevronRightIcon} tip={t.message.next} size="sm" isDisabled={index >= attempts.length - 1 || busy} onPress={() => setIndex(index + 1)} />
            </span>
          ) : null}
          <IconButton icon={CopyIcon} tip={t.common.copy} size="sm" onPress={copy} />
          <IconButton icon={RetryIcon} tip={t.common.retry} size="sm" isDisabled={busy} onPress={() => onRetry(answer, "again")} />
          <IconButton
            icon={ThumbsUpIcon}
            tip={t.message.goodAnswer}
            size="sm"
            className={clsx(shown.rating === "HELPFUL" && "is-pressed")}
            onPress={() => onFeedback(message, shown.rating === "HELPFUL" ? null : "HELPFUL")}
          />
          {downMenu}
          {moreMenu}
        </div>
      ) : null}
    </div>
  );
});

export interface ThreadAnswerProps extends Omit<AnswerProps, "answer"> {
  /** The stored answer; unset while the row shows the live turn of `conversation`. */
  answer?: AnswerView;
  conversation?: string;
  /** The stored question a retry or edit replaces (live turn only). */
  question?: Message;
}

/** One answer row of the thread, live or stored. The answer being written is the one row that reads the live turn, so
 *  only it re-renders as the answer arrives; when it is stored the same row (same component, same key) shows the
 *  stored copy, so nothing on screen is re-mounted. */
export const ThreadAnswer = memo(function ThreadAnswer({ answer, conversation, question, ...props }: ThreadAnswerProps) {
  const live = useLiveTurn(answer ? undefined : conversation);
  const view = useMemo(() => answer ?? (live ? liveAnswer(live, question) : undefined), [answer, live, question]);
  return view ? <Answer answer={view} {...props} /> : null;
});

/** Above an answer (preview `freshnessHtml`): which source changed and Update answer; on an earlier attempt, the way back to the
 *  latest; after an update, what it was updated from and the previous answer one click away. */
function FreshnessNotice({ freshness, busy, onUpdate, onLatest, onPrevious }: { freshness: Freshness; busy: boolean; onUpdate: () => void; onLatest: () => void; onPrevious: () => void }) {
  const t = useMessages(chatText);
  if (!freshness) return null;
  if (freshness.kind === "earlier")
    return (
      <div className="chat-outdated chat-outdated--old">
        <HistoryIcon className="i i-sm" aria-hidden />
        <span className="chat-outdated__text">{t.message.earlier}</span>
        <Button variant="ghost" size="sm" onPress={onLatest}>
          {t.message.latest}
        </Button>
      </div>
    );
  if (freshness.kind === "updated")
    return (
      <p className="chat-hint chat-hint--ok">
        <CheckIcon className="i i-xs" aria-hidden />
        <span>{t.message.updatedFrom}</span>
        <b translate="no">{freshness.from.title}</b>
        <Button variant="ghost" size="sm" isDisabled={busy} onPress={onPrevious}>
          {t.message.previous}
        </Button>
      </p>
    );
  const { changed } = freshness;
  const first = changed[0]!;
  return (
    <div className="chat-outdated" role="status">
      <RetryIcon className="i i-sm" aria-hidden />
      <span className="chat-outdated__text">
        {changed.length > 1 ? (
          <span>{t.message.changedMany(changed.length)}</span>
        ) : (
          <>
            <b translate="no">{first.title}</b> <span>{t.message.changedOne}</span>
          </>
        )}
        {first.updateTime ? (
          <>
            <span className="res-dot" aria-hidden>
              ·
            </span>
            <span>{rel(first.updateTime)}</span>
          </>
        ) : null}
      </span>
      <Button variant="secondary" size="sm" isDisabled={busy} onPress={onUpdate}>
        {t.message.updateAnswer}
      </Button>
    </div>
  );
}

/** One chip per cited document (preview `sourcesHtml`): its numbers open the matching references. */
function SourceChip({ source: s, active, onPress }: { source: AnswerSource; active: boolean; onPress: () => void }) {
  const t = useMessages(chatText);
  const item = useItem(s.item);
  const places = [...new Set(s.references.map(locationLabel).filter(Boolean))];
  const ns = [s.n, ...(s.aliases ?? [])];
  const title = s.title || item.data?.displayName || t.common.document;
  const where = places.length ? `, ${places.join("; ")}` : "";
  return (
    <Tip content={`${title}${where.replace(/^, /, " · ")}`}>
      <button type="button" className="chat-source" aria-pressed={active} aria-label={t.message.sourceChip({ ns, title: `${title}${where}` })} onClick={onPress}>
        <span className="chat-source__ns" aria-hidden>
          {ns.map((n) => (
            <span key={n} className="chat-source__n">
              {n}
            </span>
          ))}
        </span>
        <FileIcon mime={item.data?.document?.mimeType} name={item.data?.document?.fileName ?? title} size="sm" />
        <span className="truncate" translate="no">
          {title}
        </span>
      </button>
    </Tip>
  );
}
