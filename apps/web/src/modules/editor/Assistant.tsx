"use client";

import { Button } from "@heroui/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { IconButton } from "@/components/ui";
import { AlertIcon, CheckIcon, ChevronDownIcon, QuillIcon, RefreshIcon, SendIcon, StopIcon, XIcon } from "@/components/ui/icons";

import { fmtKeys } from "./keys";
import { showSuggestion } from "./suggestion";
import { useEditorUi, type AssistAction, type AssistSession, type EditorAssistant, type EditorHandle } from "./useDocumentEditor";

/** What can be asked in one press, by what is being asked about. */
const GENERAL: Record<"passage" | "place", readonly AssistAction[]> = {
  passage: ["IMPROVE", "SHORTEN", "EXPAND", "CITE", "PROOFREAD"],
  place: ["CONTINUE"],
};

/** How many quick requests show at once; the rest are one press away. */
const SHOWN = 5;

/** The assistant's box, standing in the text right under what it is about. */
export function AssistantBox({ editor }: { editor: EditorHandle }) {
  const { assistant, controller } = editor;
  if (!assistant?.session) return null;
  return createPortal(<Box key={assistant.session.id} editor={editor} assistant={assistant} session={assistant.session} />, controller.box);
}

function Box({ editor, assistant, session }: { editor: EditorHandle; assistant: EditorAssistant; session: AssistSession }) {
  const { controller, t, config } = editor;
  const a = t.assist;
  const [text, setText] = useState("");
  const [all, setAll] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const show = useEditorUi(controller, (ui) => ui.suggestion?.show ?? "changes");
  const changed = useEditorUi(controller, (ui) => ui.suggestion?.comparison?.changes.length ?? -1);
  const { phase, target } = session;

  // The line to type in is ready as soon as the box stands in the text; when the text is ready, taking it is one key.
  useEffect(() => {
    if (phase === "working") return;
    const frame = requestAnimationFrame(() => {
      field.current?.focus({ preventScroll: true });
      root.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [phase]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text, phase]);

  const asking = a.ask[session.section && target.kind !== "place" ? "section" : target.kind];
  const send = () => {
    const instruction = text.trim();
    if (!instruction) return;
    setText("");
    assistant.ask({ instruction });
  };
  const same = phase === "ready" && changed === 0;
  /** What was asked is to fill a gap: the same text back means the documents do not say it. */
  const gap = same && target.kind === "blocks" && controller.now.doc.nodeAt(target.from + 1)?.type.name === "gap";
  const quick = [
    ...GENERAL[target.kind === "place" ? "place" : "passage"].filter((action) => action !== "CITE" || config.references !== null).map((action) => ({ key: action as string, label: a.quick[action], run: () => assistant.ask({ action }) })),
    ...assistant.quick.filter((q) => q.scope === (session.section ? "SECTION" : "PASSAGE")).map((q) => ({ key: q.label, label: q.label, run: () => assistant.ask({ instruction: q.instruction }) })),
  ];
  const doing = { READ: a.reading, SEARCH: a.searching, WRITE: a.writing }[session.step];

  return (
    <div
      ref={root}
      className="ed-ask"
      role="dialog"
      aria-label={a.label}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          assistant.close();
        } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && phase === "ready" && !same) {
          e.preventDefault();
          assistant.accept();
        }
      }}
    >
      {phase === "working" ? (
        <div className="ed-ask__row" role="status">
          <span className="chat-think" aria-hidden>
            <i />
            <i />
          </span>
          <span className="grow ed-ask__doing">{doing}</span>
          <Button size="sm" variant="ghost" onPress={assistant.stop}>
            <StopIcon className="i" aria-hidden />
            {a.stop}
          </Button>
        </div>
      ) : null}
      {phase === "ready" ? (
        <div className="ed-ask__row ed-ask__row--decide">
          <span className="sr-only" role="status">
            {a.ready}
          </span>
          {same ? (
            <span className="grow ed-ask__doing">{gap ? a.notFound : a.unchanged}</span>
          ) : (
            <Button size="sm" variant="primary" onPress={assistant.accept} aria-keyshortcuts="Meta+Enter">
              <CheckIcon className="i" aria-hidden />
              {a.accept}
              <span className="ed-key">{fmtKeys("Mod+Enter")}</span>
            </Button>
          )}
          <Button size="sm" variant="secondary" onPress={assistant.close}>
            {same ? a.close : a.discard}
          </Button>
          <IconButton icon={RefreshIcon} tip={a.retry} size="sm" onPress={assistant.retry} />
          {!same && target.kind !== "place" ? (
            <Button size="sm" variant="ghost" className="ed-ask__view" onPress={() => controller.view && showSuggestion(controller.view, show === "new" ? "changes" : "new")}>
              {show === "new" ? a.compare : a.clean}
            </Button>
          ) : null}
        </div>
      ) : null}
      {phase === "failed" ? (
        <div className="ed-ask__row ed-ask__problem" role="alert">
          <AlertIcon className="i" aria-hidden />
          <span className="grow">
            <span className="medium">{a.failed}. </span>
            {session.problem}
          </span>
          <Button size="sm" variant="secondary" onPress={assistant.retry}>
            {a.retry}
          </Button>
        </div>
      ) : null}
      {phase === "working" ? null : (
        <form
          className="ed-ask__form"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <QuillIcon className="i" aria-hidden />
          <textarea
            ref={field}
            className="ed-ask__field"
            rows={1}
            value={text}
            placeholder={phase === "ready" ? a.follow : asking}
            aria-label={phase === "ready" ? a.follow : asking}
            maxLength={2000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          />
          {text.trim() ? (
            <Button size="sm" variant="primary" isIconOnly type="submit" aria-label={a.send}>
              <SendIcon aria-hidden />
            </Button>
          ) : phase === "ready" ? null : (
            <IconButton icon={XIcon} tip={a.close} size="sm" onPress={assistant.close} />
          )}
        </form>
      )}
      {phase === "ask" || phase === "failed" ? (
        <div className="ed-ask__quick">
          {(all || quick.length <= SHOWN + 1 ? quick : quick.slice(0, SHOWN)).map((q) => (
            <Button key={q.key} size="sm" variant="secondary" className="ed-chip" onPress={q.run}>
              {q.label}
            </Button>
          ))}
          {all || quick.length <= SHOWN + 1 ? null : (
            <Button size="sm" variant="ghost" className="ed-chip" onPress={() => setAll(true)}>
              {a.more}
              <ChevronDownIcon className="i i-xs" aria-hidden />
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}
