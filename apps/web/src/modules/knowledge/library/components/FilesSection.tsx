"use client";

import { Button } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type DragEvent, type ReactNode } from "react";

import { ErrorState } from "@/components/ui/ErrorState";
import { AlertCircleIcon, BotIcon, EyeIcon, LockIcon, PencilIcon, SendIcon, UploadIcon } from "@/components/ui/icons";
import { NoMatches } from "@/components/ui/NoMatches";
import { Page } from "@/components/ui/Page";
import { Pager } from "@/components/ui/Pager";
import { SearchInput } from "@/components/ui/SearchInput";
import { libraryText } from "@/i18n/messages/library";
import { samplesText } from "@/i18n/messages/samples";
import { resourceId } from "@/lib/api/client";
import { SEARCH_PAUSE_MS, useDebounced } from "@/lib/debounce";
import { relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { nameSearch } from "@/modules/curation/docFilter";
import { useCounts } from "@/modules/curation/queries";
import { SampleEmpty } from "@/modules/samples";

import { itemTypeOf, type Resource } from "../../model";
import { KnowledgeHeader } from "../../components/KnowledgeHeader";
import type { MenuEntry } from "../../components/ResourceActions";
import { useContributionTargets, useKnowledgeModel } from "../../queries";
import { originParam } from "../../reader/links";
import { entriesOf, pickedFromEntries, pickedFromInput } from "../../upload-sources";
import { myFilesFilter } from "../api";
import { prepareFiles, useAddToMyFiles, useMyFilesUploads } from "../my-files";
import { LIBRARY_PAGE, useMyFiles, useMyOpenContributions } from "../queries";
import { ContributionDrawer } from "./ContributionDrawer";
import { Gallery, GallerySkeleton, KIND_IDS, KINDS, LibTile, TileState, UploadTile, ViewBar, type Kind } from "./LibTile";
import { needsTools } from "./parts";
import { ShareFileDialog } from "./ShareFileDialog";

const kindFilter = (kind: Kind) => `(${KINDS[kind].map((id) => `itemType = ${itemTypeOf(id)}`).join(" OR ")})`;

/**
 * My files (the member's personal collection, preview `filesTab`): everything they uploaded or the assistant made for them,
 * as a gallery, one server page at a time. Upload (the top row's one action) opens the file picker straight away, and the
 * whole page takes dropped files; each file then shows its own progress and is prepared by the system — nothing else to
 * press. A file sent to the reviewers stays here until it's published; `?open=<contribution>` (the bell, the Reader) opens
 * the reviewer's answer over the page. A visitor has no files (nothing is read): the empty state asks them to sign in first.
 */
export function FilesSection() {
  const { id: ws, can, member, visitor } = useWorkspace();
  const t = useMessages(libraryText);
  const first = useMessages(samplesText).empty.files;
  const qc = useQueryClient();
  const router = useRouter();
  const opened = useSearchParams().get("open");
  const { add, pick } = useAddToMyFiles();
  const { uploads: all, preparing } = useMyFilesUploads();
  const uploads = all.filter((u) => u.workspace === ws);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind | "all">("all");
  const search = nameSearch(useDebounced(q, SEARCH_PAUSE_MS));
  const isPreparing = (name: string | undefined, state: string | undefined) => state === "RUNNING" || (state === "PENDING" && preparing.has(name ?? ""));
  const files = useMyFiles([search, kind === "all" ? "" : kindFilter(kind)].filter(Boolean).join(" AND "), (page) =>
    page?.items?.some((i) => isPreparing(i.name, i.document?.indexingState)) ? 4000 : false,
  );
  const items = files.data?.items ?? [];
  const { toResource } = useKnowledgeModel();
  const targets = useContributionTargets();
  const open = useMyOpenContributions(items.map((i) => i.name ?? "")).data;
  const [sharing, setSharing] = useState<Resource | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const filtered = !!q || kind !== "all";
  const total = files.total ?? items.length;
  const long = needsTools(total, filtered);
  const counts = useCounts(
    KIND_IDS.map((k) => (member?.personalCollection ? { of: "items" as const, filter: `${myFilesFilter(member.personalCollection)} AND ${kindFilter(k)}` } : null)),
    { enabled: long && !visitor },
  ).data;

  // ?open=<id> opens that contribution once, then leaves the address clean (a visitor's waits until they've signed in).
  useEffect(() => {
    if (!opened || visitor) return;
    setAnswer(opened);
    router.replace("/knowledge/library?tab=files", { scroll: false });
  }, [opened, visitor, router]);

  const canContribute = can("contributions.create") && targets.data.length > 0;
  const empty = !uploads.length && (visitor || (files.data !== undefined && !total && !filtered && files.page === 1));

  const upload = (variant: "primary" | "secondary") => (
    <Button variant={variant} onPress={() => pick()}>
      <UploadIcon className="i" aria-hidden />
      {t.files.upload}
    </Button>
  );

  const tile = (r: Resource) => {
    const doc = r.item.document;
    const state = doc?.indexingState;
    const contribution = open?.get(r.name);
    const attachment = doc?.purpose === "CONVERSATION_ATTACHMENT";
    const busy = isPreparing(r.name, state);
    const failed = doc?.contentState === "FAILED" || (state === "FAILED" && !preparing.has(r.name));
    let mark: ReactNode = null;
    if (contribution?.state === "CHANGES_REQUESTED") {
      mark = (
        <TileState
          icon={<PencilIcon className="i i-sm" aria-hidden />}
          action={
            <Button size="sm" variant="ghost" className="lib-tile__retry" onPress={() => setAnswer(resourceId(contribution.name))}>
              {t.files.revise}
            </Button>
          }
        >
          {t.files.changes}
        </TileState>
      );
    } else if (busy) mark = <TileState>{t.files.preparing}</TileState>;
    else if (failed) {
      mark = (
        <TileState
          danger
          icon={<AlertCircleIcon className="i i-sm" aria-hidden />}
          action={
            <Button size="sm" variant="ghost" className="lib-tile__retry" onPress={() => void prepareFiles(qc, ws, [r.name])}>
              {t.files.retry}
            </Button>
          }
        >
          {t.files.failed}
        </TileState>
      );
    } else if (state === "UNSUPPORTED") {
      mark = (
        <TileState icon={<EyeIcon className="i i-sm" aria-hidden />} tip={t.files.openOnlyTip}>
          {t.files.openOnly}
        </TileState>
      );
    }
    // A copy the assistant made (or a file changed since) waits until its owner wants answers from it. A file attached in
    // New chat is prepared on its own and can't be contributed.
    const extra: MenuEntry[] = attachment
      ? []
      : [
          ...(!busy && (state === "PENDING" || state === "OUTDATED") ? [{ id: "prepare", label: t.files.useInAnswers, icon: BotIcon, run: () => void prepareFiles(qc, ws, [r.name]) }] : []),
          ...(canContribute && !contribution ? [{ id: "contribute", label: t.files.contribute, icon: SendIcon, run: () => setSharing(r) }] : []),
        ];
    return (
      <LibTile
        key={r.id}
        resource={r}
        from={originParam({ kind: "library", tab: "files" })}
        q={q}
        meta={[relInline(r.updated), contribution && contribution.state !== "CHANGES_REQUESTED" ? t.files.sentForReview : r.typeMeta.label]}
        state={mark}
        tone={busy ? "busy" : failed ? "failed" : undefined}
        extra={extra}
      />
    );
  };

  let body: ReactNode;
  if (empty) body = <SampleEmpty icon={UploadIcon} title={first.title} description={first.desc} kinds={["ANSWER", "QUIZ"]} action={upload("secondary")} />;
  else if (files.data === undefined) body = files.isError ? <ErrorState error={files.error} onRetry={() => void files.refetch()} /> : <GallerySkeleton tiles={8} />;
  else {
    body = (
      <>
        <ViewBar kinds={long ? KIND_IDS.filter((_, i) => counts[i]) : []} kind={kind} onKind={setKind}>
          {long ? <SearchInput value={q} onChange={setQ} placeholder={t.files.search} /> : null}
        </ViewBar>
        {items.length || uploads.length ? (
          <Gallery>
            {files.page === 1 ? uploads.map((u) => <UploadTile key={u.id} upload={u} />) : null}
            {items.map((i) => tile(toResource(i)))}
          </Gallery>
        ) : (
          <NoMatches
            what={t.files.noMatches}
            onClear={() => {
              setQ("");
              setKind("all");
            }}
          />
        )}
        {files.hasNext || files.page > 1 ? (
          <Pager page={files.page} pageSize={LIBRARY_PAGE} total={files.total} pageCount={items.length} hasNext={files.hasNext} onPageChange={files.setPage} />
        ) : null}
      </>
    );
  }

  const carriesFiles = (e: DragEvent) => !!member?.personalCollection && e.dataTransfer.types.includes("Files");
  const onDrop = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    setDragging(false);
    // Entries are only readable while the drop event runs: take them now, walk the folders after.
    const entries = entriesOf(e.dataTransfer);
    if (entries.some((x) => x.isDirectory)) void pickedFromEntries(entries).then(add);
    else add(pickedFromInput(e.dataTransfer.files));
  };

  return (
    <div
      className={clsx("lib-dropzone", dragging && "is-drag")}
      onDragOver={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <Page width="wide" className="lib">
        <KnowledgeHeader
          section="files"
          actions={empty ? null : upload("primary")}
          meta={
            empty ? null : (
              <span className="row gap-4">
                <LockIcon className="i i-sm" aria-hidden />
                {t.files.onlyYou}
              </span>
            )
          }
        />
        {body}
      </Page>
      <div className="lib-veil" aria-hidden>
        <div className="lib-veil__box">
          <UploadIcon className="i i-lg" />
          <span className="lib-veil__title">{t.files.drop}</span>
        </div>
      </div>
      {sharing ? <ShareFileDialog resource={sharing} onClose={() => setSharing(null)} /> : null}
      {answer ? <ContributionDrawer key={answer} id={answer} onClose={() => setAnswer(null)} /> : null}
    </div>
  );
}
