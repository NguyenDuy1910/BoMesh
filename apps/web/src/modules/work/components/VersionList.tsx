"use client";

import { Button, Chip } from "@heroui/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { EmptyState, SkeletonRows, toast } from "@/components/ui";
import { ChevronDownIcon, UndoIcon } from "@/components/ui/icons";
import { artifactsText } from "@/i18n/messages/artifacts";
import { workText } from "@/i18n/messages/work";
import { errorMessage, resourceId } from "@/lib/api/client";
import { plural, rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { listRevisionPage, rollbackRevision, type ArtifactRevision } from "@/modules/artifacts/api";
import { versionsOf } from "@/modules/artifacts/model";
import { artifactKeys } from "@/modules/artifacts/queries";

import { wordCount, type Artifact } from "../model";
import { mergeVersions, versionRow, type VersionRow } from "../versions";

/** How many versions one read lists. Each carries its whole text, so the page is small and older ones are asked for. */
const PAGE = 20;

interface History {
  /** The artifact these rows are of. */
  of: string;
  rows: VersionRow[];
  /** Reads the page after the oldest one listed; null: there is none; undefined: not known before the first read. */
  next: string | null | undefined;
}

/**
 * The versions of a text artifact, newest first, with Restore (RollbackArtifact: a new revision copying the chosen
 * one). Shared by the draft's rail and the report's Versions panel, so both restore the same way. The newest page is
 * read again whenever the current revision moves; older pages are read when asked for (*Show older versions*), and
 * what was read stays listed.
 */
export function VersionList({
  artifact: a,
  canEdit,
  beforeRestore,
  onRestored,
  labelOf,
}: {
  artifact: Artifact;
  canEdit: boolean;
  /** Saves pending typing first, so it can't land on top of the restored text. */
  beforeRestore: () => Promise<void>;
  onRestored: (next: Artifact) => void;
  /** A version's stored summary in the kind's own words (a report's "The assistant wrote: …"); null: as stored. */
  labelOf?: (summary: string) => string | null;
}) {
  const { id: ws } = useWorkspace();
  const t = useMessages(workText).draft;
  const names = useMessages(artifactsText);
  const key = resourceId(a.name);
  const newest = useQuery({
    queryKey: [...artifactKeys.revisions(ws, key), "page", PAGE, a.revision ?? ""],
    queryFn: () => listRevisionPage(ws, key, { pageSize: PAGE }),
    enabled: !!key,
    placeholderData: keepPreviousData,
  });
  const [history, setHistory] = useState<History>({ of: key, rows: [], next: undefined });
  const [reading, setReading] = useState(false);
  const [restoring, setRestoring] = useState(0);
  /** Adds a page to what is listed: each text is counted here and not kept. */
  const add = (revisions: readonly ArtifactRevision[], next: (known: History["next"]) => History["next"]) => {
    const rows = versionsOf(revisions, names).map((v) => versionRow(v, wordCount));
    setHistory((h) => (h.of === key ? { of: key, rows: mergeVersions(h.rows, rows), next: next(h.next) } : { of: key, rows: mergeVersions([], rows), next: next(undefined) }));
  };
  const page = newest.data;
  useEffect(() => {
    // The first read says where the older versions start; a later one only brings the versions made since.
    if (page) add(page.revisions, (known) => (known === undefined ? page.nextPageToken : known));
    // `add` reads nothing of this render but the names of the versions' summaries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, key, names]);
  const rows = history.of === key ? history.rows : [];
  const next = history.of === key ? history.next : undefined;
  const current = rows.find((v) => v.name === a.revision)?.n ?? rows.at(-1)?.n;

  const showOlder = async () => {
    if (!next) return;
    setReading(true);
    try {
      const older = await listRevisionPage(ws, key, { pageSize: PAGE, pageToken: next });
      add(older.revisions, () => older.nextPageToken);
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    } finally {
      setReading(false);
    }
  };
  const restore = async (n: number) => {
    setRestoring(n);
    try {
      await beforeRestore();
      onRestored(await rollbackRevision(ws, key, n));
      toast(t.restored);
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    } finally {
      setRestoring(0);
    }
  };
  if (!rows.length) return newest.isPending ? <SkeletonRows rows={3} /> : <EmptyState icon={UndoIcon} title={t.noVersionsTitle} description={t.noVersionsText} compact />;
  return (
    <>
      {[...rows].reverse().map((v) => (
        <div key={v.n} className="dr-ver">
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="medium truncate">{labelOf?.(v.summary) ?? (v.n === 1 && v.author === "assistant" ? t.firstDraft : v.summary)}</div>
            <div className="t-xs muted">
              {rel(v.createTime)}
              {v.words === null ? "" : ` · ${plural(v.words, "word")}`}
            </div>
          </div>
          {v.n === current ? (
            <Chip size="sm" variant="tertiary">
              {t.current}
            </Chip>
          ) : canEdit ? (
            <Button size="sm" variant="ghost" onPress={() => void restore(v.n)} isPending={restoring === v.n} isDisabled={!!restoring || a.state === "GENERATING"}>
              {t.restore}
            </Button>
          ) : null}
        </div>
      ))}
      {next ? (
        <div className="dr-ver">
          <Button size="sm" variant="ghost" onPress={() => void showOlder()} isPending={reading}>
            <ChevronDownIcon className="i" aria-hidden />
            {reading ? t.readingOlder : t.showOlder}
          </Button>
        </div>
      ) : null}
    </>
  );
}
