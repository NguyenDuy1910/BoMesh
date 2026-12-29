"use client";

import { buttonVariants } from "@heroui/react";
import NextLink from "next/link";
import { useMemo, useState } from "react";

import { ErrorState } from "@/components/ui/ErrorState";
import { BookmarkIcon } from "@/components/ui/icons";
import { NoMatches } from "@/components/ui/NoMatches";
import { SearchInput } from "@/components/ui/SearchInput";
import { libraryText } from "@/i18n/messages/library";
import { samplesText } from "@/i18n/messages/samples";
import { relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { SampleEmpty } from "@/modules/samples";

import { useHasDocuments } from "../../browse/useCatalog";
import { docTypeOf, fold, tokens, type DocTypeId, type Resource } from "../../model";
import { useItemsByName, useKnowledgeModel, useSavedItems } from "../../queries";
import { originParam } from "../../reader/links";
import { Gallery, GallerySkeleton, KIND_IDS, KINDS, LibTile, ViewBar, type Kind } from "./LibTile";
import { needsTools, SortMenu } from "./parts";

type SavedSort = keyof (typeof libraryText)["vi"]["saved"]["sorts"];

/** Every search word appears in the title, summary, type or collection (preview `scoreRes > 0`). */
export function matchesWords(r: Resource, words: readonly string[]): boolean {
  if (!words.length) return true;
  const hay = fold([r.title, r.fileName, r.summary, r.typeMeta.label, r.base?.displayName ?? ""].join(" "));
  return words.every((w) => hay.includes(w));
}

const isKind = (r: Resource, kind: Kind) => (KINDS[kind] as readonly DocTypeId[]).includes(docTypeOf(r.item.itemType));

/**
 * Saved (preview `savedTab`): resources the member keeps coming back to, as a gallery. A tile's bookmark removes it (with
 * Undo). Search and sort appear once the list is long enough, the kinds once it holds more than one.
 */
export function SavedSection() {
  const t = useMessages(libraryText);
  const saved = useSavedItems();
  const items = useItemsByName((saved.data ?? []).map((s) => s.item));
  const documents = useHasDocuments({ enabled: saved.isSuccess && !saved.data.length });
  const empty = useMessages(samplesText).empty.saved;
  const { toResource } = useKnowledgeModel();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SavedSort>("saved");
  const [kind, setKind] = useState<Kind | "all">("all");

  const all = useMemo(
    () =>
      (saved.data ?? []).flatMap((s) => {
        const item = items.items.get(s.item);
        return item && item.state !== "DELETED" ? [toResource(item)] : [];
      }),
    [saved.data, items.items, toResource],
  );
  const shown = useMemo(() => {
    const words = tokens(q);
    const out = all.filter((r) => matchesWords(r, words) && (kind === "all" || isKind(r, kind)));
    if (sort === "updated") out.sort((a, b) => (b.updated ?? "").localeCompare(a.updated ?? ""));
    else if (sort === "title") out.sort((a, b) => a.title.localeCompare(b.title));
    return out;
  }, [all, q, sort, kind]);

  if (saved.isError && !saved.data) return <ErrorState error={saved.error} onRetry={() => void saved.refetch()} />;
  if (saved.isPending || items.isPending) return <GallerySkeleton tiles={6} />;
  if (items.isError && !all.length) return <ErrorState error={items.error} onRetry={items.refetch} />;
  if (!all.length) {
    return (
      <SampleEmpty
        icon={BookmarkIcon}
        title={empty.title}
        description={empty.desc}
        kinds={["ANSWER"]}
        ownFirst={documents}
        action={
          documents ? (
            <NextLink href="/knowledge" className={buttonVariants({ variant: "primary" })}>
              {empty.find}
            </NextLink>
          ) : undefined
        }
      />
    );
  }

  return (
    <>
      <ViewBar kinds={KIND_IDS.filter((k) => all.some((r) => isKind(r, k)))} kind={kind} onKind={setKind}>
        {needsTools(all.length, q) ? (
          <>
            <SearchInput value={q} onChange={setQ} placeholder={t.saved.search} />
            <SortMenu value={sort} options={t.saved.sorts} onChange={setSort} />
          </>
        ) : null}
      </ViewBar>
      {shown.length ? (
        <Gallery>
          {shown.map((r) => (
            <LibTile key={r.id} resource={r} from={originParam({ kind: "library", tab: "saved" })} q={q} save meta={[relInline(r.updated), r.base?.displayName]} />
          ))}
        </Gallery>
      ) : (
        <NoMatches
          what={t.saved.noMatches}
          onClear={() => {
            setQ("");
            setKind("all");
          }}
        />
      )}
    </>
  );
}
