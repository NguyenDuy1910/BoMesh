"use client";

import { Button } from "@heroui/react";
import clsx from "clsx";
import { Pencil, Upload } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { FileIcon } from "@/components/ui/FileIcon";
import { LinkButton } from "@/components/ui/LinkButton";
import { List, ListItem } from "@/components/ui/List";
import { NoMatches } from "@/components/ui/NoMatches";
import { Page } from "@/components/ui/Page";
import { Pager } from "@/components/ui/Pager";
import { PageHeader } from "@/components/ui/PageHeader";
import { SearchInput } from "@/components/ui/SearchInput";
import { Segmented } from "@/components/ui/Segmented";
import { SkeletonRows } from "@/components/ui/SkeletonRows";
import { libraryText } from "@/i18n/messages/library";
import { useAppear } from "@/lib/appear";
import { SEARCH_PAUSE_MS, useDebounced } from "@/lib/debounce";
import { fmtNum } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { BROWSE_PATH } from "@/lib/navigation";
import { useWorkspace } from "@/lib/workspace";

import { quote } from "../../api";
import { ContributeButton } from "../../components/KnowledgeHeader";
import { LifecycleChip } from "../../components/LifecycleChip";
import { ResDot } from "../../components/ResourceRow";
import { CTB_GROUPS, eventLine, type ContributionGroup } from "../contributions";
import { LIBRARY_PAGE, useMyContributionCounts, useMyContributionPage } from "../queries";
import { useRemovingContributions } from "../useContributionActions";
import { useContributionViews } from "../useContributionViews";
import { ContributionDrawer } from "./ContributionDrawer";
import { needsTools } from "./parts";

/**
 * My contributions (`/contributions`, preview `P.contributions`): what the member shared, where it stands and
 * what to do next, one server page of a group at a time (search matches the document name). `?open=<id>` (
 * the bell, the Reader, the submit toast) opens that contribution once. A visitor has none (nothing is read): the empty
 * state, Contribute asking them to sign in first.
 */
export function ContributionsPage() {
  const { can, visitor } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const removing = useRemovingContributions();
  const [seg, setSeg] = useState<ContributionGroup>("all");
  const m = useMessages();
  const t = useMessages(libraryText);
  const [q, setQ] = useState("");
  const term = useDebounced(q, SEARCH_PAUSE_MS).trim().replace(/\*/g, "");
  const query = useMyContributionPage(seg, term ? `itemDisplayName = ${quote(`*${term}*`)}` : "");
  const counts = useMyContributionCounts();
  /** The list read after the first paint fades in where its skeleton rows were. */
  const appear = useAppear(!visitor && query.isPending);
  const [open, setOpen] = useState<{ id: string; revise?: boolean } | null>(null);
  const canContribute = can("contributions.create");

  // ?open=<id> opens that contribution once, then leaves the address clean (a visitor's waits until they've signed in).
  const requested = params.get("open");
  useEffect(() => {
    if (!requested || visitor) return;
    setOpen({ id: requested });
    const next = new URLSearchParams(params.toString());
    next.delete("open");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [requested, visitor, params, pathname, router]);

  const list = useMemo(() => (query.data?.contributions ?? []).filter((c) => !removing.has(c.name ?? "")), [query.data, removing]);
  const views = useContributionViews(list);
  const rows = useMemo(() => list.map(views.view), [list, views.view]);
  const everything = counts.all ?? query.data?.totalSize ?? rows.length;

  const drawer = open ? <ContributionDrawer key={open.id} id={open.id} focusRevise={open.revise} onClose={() => setOpen(null)} /> : null;

  /* Nothing sent yet: the empty state carries Contribute, so the top row doesn't repeat it. */
  const none = visitor || (!!query.data && !everything && seg === "all" && !term);
  let body;
  if (!visitor && query.isError && !query.data) body = <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  else if (!visitor && (query.isPending || (views.isPending && list.length && !rows.some((v) => v.candidate || v.revised)))) body = <SkeletonRows rows={4} />;
  else if (none) {
    body = (
      <EmptyState
        icon={Upload}
        title={t.contributions.emptyTitle}
        description={canContribute ? t.contributions.emptyCanContribute : t.contributions.empty}
        actions={
          canContribute ? (
            <ContributeButton variant="primary" />
          ) : (
            <LinkButton href={BROWSE_PATH}>{t.saved.browse}</LinkButton>
          )
        }
        boxed
        className={appear}
      />
    );
  } else {
    // One filter per state a contribution can be in (counts only where there is something); search earns its place on a long list.
    const options = CTB_GROUPS.map(([id]) => {
      const n = id === "all" ? 0 : (counts[id] ?? 0);
      const label = m.knowledge.contributionGroups[id];
      return { value: id, label: n ? `${label} · ${fmtNum(n)}` : label };
    });
    body = (
      <>
        <div className={clsx("toolbar lib-bar", appear)}>
          <div className="lib-ctb-seg">
            <Segmented value={seg} label={t.contributions.show} onChange={setSeg} options={options} />
          </div>
          {needsTools(everything, q) ? <SearchInput value={q} onChange={setQ} placeholder={t.contributions.search} /> : null}
        </div>
        {rows.length ? (
          <>
            <List className={clsx("lib-list", appear)}>
              {rows.map((v) => (
                <ListItem
                  key={v.id}
                  className="lib-ctb"
                  lead={<FileIcon name={v.fileName} mime={v.mime} />}
                  title={v.title}
                  contentTitle
                  titleExtra={<LifecycleChip lifecycle={v.life} size="sm" />}
                  description={
                    <span className="lib-ctb__desc">
                      {/* No collection yet (the assistant suggests one): the event says where it stands. */}
                      {v.base ? (
                        <>
                          <span className="lib-ctb__kb" translate="no">
                            {v.base}
                          </span>
                          <ResDot />
                        </>
                      ) : null}
                      <span className="truncate">{eventLine(v.contribution, v.ctx)}</span>
                    </span>
                  }
                  // The one row action, only when it waits on the member; everything else is in its panel.
                  actions={
                    v.life === "changes" ? (
                      <Button size="sm" variant="secondary" onPress={() => setOpen({ id: v.id, revise: true })}>
                        <Pencil className="i" aria-hidden />
                        {t.contributions.revise}
                      </Button>
                    ) : null
                  }
                  onPress={() => setOpen({ id: v.id })}
                />
              ))}
            </List>
            {query.hasNext || query.page > 1 ? (
              <Pager page={query.page} pageSize={LIBRARY_PAGE} total={query.total} pageCount={list.length} hasNext={query.hasNext} onPageChange={query.setPage} />
            ) : null}
          </>
        ) : (
          <NoMatches
            what={t.contributions.noMatches}
            onClear={() => {
              setQ("");
              setSeg("all");
            }}
          />
        )}
      </>
    );
  }

  return (
    <Page width="wide" className="lib">
      <PageHeader title={m.nav.myContributions} actions={canContribute && !none ? <ContributeButton variant="primary" /> : null} />
      {body}
      {drawer}
    </Page>
  );
}
