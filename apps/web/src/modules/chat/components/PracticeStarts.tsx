"use client";

import { useQueries } from "@tanstack/react-query";
import { CircleCheck, Target } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { chatText } from "@/i18n/messages/chat";
import { resourceId } from "@/lib/api/client";
import { useLang, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { artifactKeys, getRevision, useArtifactTemplates } from "@/modules/artifacts";
import { itemName } from "@/modules/knowledge/api";
import { useItemsByName } from "@/modules/knowledge/queries";
import { templateArt, templateLook, type TemplateLook } from "@/modules/templates";
import { gradedAttempts, weakTopics, type KeptAttempt, type MissedTopic } from "@/modules/work/attempt";
import { practiceHref } from "@/modules/work/kinds";
import { parseQuiz } from "@/modules/work/quiz";

import { isPracticeStart, PRACTICE_DEFAULTS, practiceStarts, setNewChatStart, templateText, useNewChatStart, type PracticeStart } from "../newChat";
import { focusComposer } from "./NewChatBox";
import { TemplateStrip, type StripItem } from "./TemplateStrip";

/** The client's own start, Your weak spots: a tone no server quiz template uses, a target, a sheet of a few questions. */
const weakLook = (index: number): TemplateLook => ({ tone: "pink", icon: Target, sketch: templateArt({ kind: "QUIZ", options: { questions: "5" } }, index) });
/** The newest graded attempts read for weak spots: enough to say where a person is weak now, few enough to load at once. */
const ATTEMPTS = 5;

/**
 * Where the person is weakest: the topics of the questions missed in the graded attempts this device kept
 * (`bomesh.work.attempt.{id}`), each read against the quiz revision it was taken on. A quiz that is gone, or no longer
 * theirs to read, adds nothing. `pending` until the kept attempts and their quizzes have been read.
 */
function useWeakTopics(): { topics: MissedTopic[]; pending: boolean } {
  const { id: ws } = useWorkspace();
  /* Read after mounting: the server render has no storage, and both must agree on the first paint. */
  const [kept, setKept] = useState<KeptAttempt[] | null>(null);
  useEffect(() => setKept(gradedAttempts().slice(0, ATTEMPTS)), []);
  const texts = useQueries({
    queries: (kept ?? []).map((k) => ({
      // The quiz page's own key for a revision's text (`useArtifactText`): read once for both.
      queryKey: [...artifactKeys.one(ws, k.artifact), "text", k.revision],
      queryFn: async () => (await getRevision(ws, k.artifact, resourceId(k.revision))).snapshot?.text ?? "",
      staleTime: Infinity,
      retry: false,
    })),
  });
  const topics = weakTopics((kept ?? []).flatMap((k, i) => {
    const quiz = parseQuiz(texts[i]?.data ?? "");
    return quiz ? [{ attempt: k.attempt, quiz }] : [];
  }));
  return { topics, pending: kept === null || texts.some((q) => q.isPending) };
}

/**
 * Ready-made starts under Practice's composer (contract §H): the server's quiz templates and *Your weak spots* (with
 * graded attempts on this device) as tiles in a strip. Pressing a template's tile sets its count, difficulty and
 * format (the chips in the bar say so; pressing it again goes back to the defaults); the weak-spots tile sets Practice
 * up through its address (`practiceHref`), the same way a quiz's *New quiz* does, since it brings documents. Nothing
 * is created until the primary is pressed.
 */
export function PracticeStarts() {
  const t = useMessages(chatText).practice;
  const lang = useLang();
  const { id: ws } = useWorkspace();
  const router = useRouter();
  const { practice } = useNewChatStart();
  const templates = useArtifactTemplates(ws, "QUIZ");
  const weak = useWeakTopics();
  const topics = weak.topics.slice(0, 2);
  const cited = useItemsByName(topics.flatMap((w) => w.docs.map((d) => itemName(ws, d))));
  const known = new Set([...cited.items.values()].map((d) => resourceId(d.name)));
  const docNames = [...cited.items.values()].flatMap((d) => [d.displayName ?? "", d.document?.fileName ?? ""]).filter(Boolean);
  const starts = practiceStarts(
    templates.data ?? [],
    topics.map((w) => ({ topic: w.topic, docs: w.docs.filter((d) => known.has(d)) })),
    docNames,
  );
  const byId = new Map(starts.map((s) => [s.id, s]));

  const items: StripItem[] = starts.map((s, i) => ({
    id: s.id,
    ...(s.template ? templateLook(s.template, i, CircleCheck) : weakLook(i)),
    title: s.template ? templateText(s.template.title, lang) : t.starts.weak.title,
    description: s.template ? templateText(s.template.description, lang) : t.starts.weak.desc({ topics: s.focus ?? "" }),
    /* The weak-spots tile is its documents and topics, not its options (which are Practice's defaults): never "chosen". */
    selected: !!s.template && isPracticeStart(practice, s),
  }));

  const choose = (s: PracticeStart) => {
    if (!s.template) {
      /* The address sets the options, documents and focus line (ChatHome), then puts the caret in the box. */
      router.replace(practiceHref(s.docs, { ...s.options, focus: s.focus }));
      return;
    }
    setNewChatStart({ practice: isPracticeStart(practice, s) ? PRACTICE_DEFAULTS : { ...practice, ...s.options } });
  };

  /* The weak-spots tile leads the strip: the tiles wait until it is known whether it shows (its attempts, quizzes and
     documents read), so none of them moves sideways when it lands. */
  return (
    <TemplateStrip
      label={t.starts.title}
      items={items}
      pending={templates.isPending || weak.pending || cited.isPending}
      onSelect={(x, keyboard) => {
        choose(byId.get(x.id)!);
        if (!keyboard) focusComposer();
      }}
    />
  );
}
