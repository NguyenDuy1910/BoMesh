"use client";

import { Button, Dropdown, Label, Skeleton } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useState, type Key } from "react";

import { Callout, EmptyState, ErrorState, IconButton, SkeletonRows, toast } from "@/components/ui";
import {
  AlertIcon,
  BookIcon,
  ChevronDownIcon,
  DownloadIcon,
  FileTextIcon,
  LightbulbIcon,
  RefreshIcon,
  SlidersIcon,
  TargetIcon,
} from "@/components/ui/icons";
import { workText } from "@/i18n/messages/work";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useModeHref } from "@/modules/chat/queries";

import { isSpaceStaff, workflowsFor } from "../kinds";
import { guideSections } from "../model";
import { useArtifactText } from "../queries";
import type { WorkViewProps } from "./WorkItemPage";
import { WorkMarkdown } from "./WorkMarkdown";

/** "Practice quiz from this" (New chat's mode that makes quizzes, with the guide's documents and space) + Download
 *  (preview `guideActions`). In a space the quiz workflow must fit it; outside one, there is no space to fit. */
export function GuideActions({ artifact: a, space, actions }: WorkViewProps) {
  const router = useRouter();
  const { settings, hasModule } = useWorkspace();
  const g = useMessages(workText).guide;
  const modeHref = useModeHref();
  const fits = (space ? workflowsFor(settings, space) : hasModule("spaces") ? [] : workflowsFor(settings)).some((f) => f.id === "QUIZ");
  const quizHref = fits ? modeHref("QUIZ", { docs: a.sourceItems, space: a.space }) : null;
  const label = isSpaceStaff(space) ? g.staffQuiz : g.practiceQuiz;
  const onDownload = (key: Key) => void actions.download(key === "word" ? "word" : "pdf");
  return (
    <>
      {quizHref ? (
        <Button variant="tertiary" onPress={() => router.push(quizHref)}>
          <TargetIcon className="i" aria-hidden />
          {label}
        </Button>
      ) : null}
      <Dropdown>
        <IconButton icon={DownloadIcon} tip={g.download} showTip={false} />
        <Dropdown.Popover placement="bottom end">
          <Dropdown.Menu aria-label={g.download} onAction={onDownload}>
            <Dropdown.Item id="word" textValue={g.word}>
              <FileTextIcon className="i" aria-hidden />
              <Label>{g.word}</Label>
            </Dropdown.Item>
            <Dropdown.Item id="pdf" textValue="PDF">
              <DownloadIcon className="i" aria-hidden />
              <Label>PDF</Label>
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
    </>
  );
}

const REWRITE = {
  regen: (t: string) => `Regenerate only the section “${t}” from the materials, with a fresh take. Keep every other section exactly as it is.`,
  short: (t: string) => `Make only the section “${t}” shorter. Keep every other section exactly as it is.`,
  simple: (t: string) => `Make only the section “${t}” simpler, in plain words. Keep every other section exactly as it is.`,
} as const;
/** The toast after each rewrite (`workText.guide`). */
const DONE = { regen: "regenerated", short: "shortened", simple: "simplified" } as const;

/** Study guide: one section per heading, each regenerated or rewritten on its own (preview `renderGuide`). */
export function GuideView({ artifact: a, canEdit, actions }: WorkViewProps) {
  const t = useMessages(workText);
  const g = t.guide;
  const text = useArtifactText(a);
  const [busy, setBusy] = useState<string | null>(null);
  const generating = a.state === "GENERATING";

  if (text.isPending && a.revision) return <SkeletonRows rows={8} />;
  if (text.isError)
    return (a.hiddenSourceCount ?? 0) > 0 ? (
      <Callout tone="warning" icon={AlertIcon} title={g.hiddenTitle} description={t.hiddenText} />
    ) : (
      <ErrorState error={text.error} onRetry={() => void text.refetch()} />
    );
  const sections = guideSections(text.data ?? "");
  if (!sections.length) return <EmptyState icon={BookIcon} title={g.emptyTitle} boxed />;

  const rewrite = async (id: string, title: string, mode: keyof typeof REWRITE) => {
    setBusy(id);
    const ok = await actions.revise({ instructions: REWRITE[mode](title) }, { failure: g.rewriteFailed });
    setBusy(null);
    if (ok) toast(g[DONE[mode]]);
  };

  return (
    <article className="guide" translate="no">
      {sections.map((s) => (
        <section key={s.id} className="guide-sec" aria-labelledby={`gs-${s.id}`}>
          {s.title ? (
            <div className="guide-sec__head">
              <h2 className="guide-sec__title" id={`gs-${s.id}`}>
                {s.title}
              </h2>
              <span className="grow" />
              {canEdit ? (
                <div className="guide-sec__acts" translate="yes">
                  <IconButton icon={RefreshIcon} tip={g.regenerate} size="sm" onPress={() => void rewrite(s.id, s.title, "regen")} isDisabled={!!busy || generating} />
                  <Dropdown>
                    <Button variant="ghost" size="sm" isDisabled={!!busy || generating}>
                      {g.rewrite}
                      <ChevronDownIcon className="i" aria-hidden />
                    </Button>
                    <Dropdown.Popover placement="bottom end">
                      <Dropdown.Menu aria-label={g.rewriteSection({ title: s.title })} onAction={(k: Key) => void rewrite(s.id, s.title, k === "short" ? "short" : "simple")}>
                        <Dropdown.Item id="short" textValue={g.shorter}>
                          <SlidersIcon className="i" aria-hidden />
                          <Label>{g.shorter}</Label>
                        </Dropdown.Item>
                        <Dropdown.Item id="simple" textValue={g.simpler}>
                          <LightbulbIcon className="i" aria-hidden />
                          <Label>{g.simpler}</Label>
                        </Dropdown.Item>
                      </Dropdown.Menu>
                    </Dropdown.Popover>
                  </Dropdown>
                </div>
              ) : null}
            </div>
          ) : null}
          {busy === s.id ? (
            <div className="stack gap-8" aria-busy="true">
              <Skeleton className="skeleton--line" style={{ width: "92%" }} />
              <Skeleton className="skeleton--line" style={{ width: "85%" }} />
              <Skeleton className="skeleton--line" style={{ width: "60%" }} />
            </div>
          ) : (
            <WorkMarkdown text={s.body} className="guide-sec__body" />
          )}
        </section>
      ))}
    </article>
  );
}
