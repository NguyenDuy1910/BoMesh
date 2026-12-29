"use client";

import { Button, buttonVariants } from "@heroui/react";
import NextLink from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";

import { EmptyState, Gate, NoMatches, Page, PageHeader, SearchInput, Section, SectionTabs, SkeletonCards, StatusChip } from "@/components/ui";
import { ClockIcon, PlusIcon, SendIcon, SpacesIcon, UsersIcon } from "@/components/ui/icons";
import { spacesText } from "@/i18n/messages/spaces";
import { resourceId } from "@/lib/api/client";
import { plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { useMyJoinRequests, useRequestTypes, useSpaces } from "../queries";
import { inSentence, isStaffRole, joinMode, nameList, roleLabel, spaceType, spaceTypesOf, type Space, type SpaceTypeDef } from "../types";
import { TOOLS_MIN } from "./context";
import { CreateSpaceDialog } from "./CreateSpaceDialog";
import { JoinSpaceDialog } from "./JoinSpaceDialog";
import { SpaceMark } from "./SpaceMark";

const OTHER = "other";

/**
 * `/spaces` (preview `P.spaces`): a handful of spaces fits on one screen (yours first, then the rest);
 * Mine + one tab per space type only pay off with many spaces.
 */
export function SpacesPage() {
  const m = useMessages();
  const t = useMessages(spacesText);
  const { settings, can } = useWorkspace();
  const pathname = usePathname();
  const params = useSearchParams();
  const spaces = useSpaces();
  const mine = useMyJoinRequests();
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState<{ type?: string } | null>(null);
  const [joining, setJoining] = useState<Space | null>(null);

  const types = spaceTypesOf(settings);
  const known = new Set(types.map((t) => t.key));
  const visible = spaces.data ?? [];
  const useTabs = visible.length >= TOOLS_MIN;
  const hasOther = visible.some((s) => !known.has(s.spaceType ?? ""));
  const tabList = [
    { id: "mine", label: t.spacesPage.mine },
    ...types.map((x) => ({ id: x.key, label: x.plural })),
    ...(hasOther ? [{ id: OTHER, label: types.length ? t.spacesPage.other : t.spacesPage.allSpaces }] : []),
  ];
  const tab = useTabs && tabList.some((x) => x.id === params.get("tab")) ? params.get("tab")! : "mine";
  const canCreate = can("spaces.create");
  const manageAll = can("spaces.update");
  const order = types.map((t) => t.key);
  const rank = (s: Space) => (order.includes(s.spaceType ?? "") ? order.indexOf(s.spaceType ?? "") : order.length);
  const byName = (a: Space, b: Space) => Number(!!b.callerRole) - Number(!!a.callerRole) || (a.displayName ?? "").localeCompare(b.displayName ?? "");
  const yours = visible.filter((s) => !!s.callerRole).sort((a, b) => rank(a) - rank(b) || (a.displayName ?? "").localeCompare(b.displayName ?? ""));

  const all = !useTabs
    ? visible
    : tab === "mine"
      ? yours
      : visible.filter((s) => (tab === OTHER ? !known.has(s.spaceType ?? "") : s.spaceType === tab)).sort(byName);
  const needle = q.trim().toLowerCase();
  const match = (s: Space) => !needle || `${s.displayName} ${s.description ?? ""}`.toLowerCase().includes(needle);

  const openCreate = (type?: string) => setCreating({ type });
  const card = (s: Space, inMine: boolean) => (
    <SpaceCard
      key={s.name}
      space={s}
      type={spaceType(s.spaceType, settings)}
      inMine={inMine}
      manager={manageAll}
      requested={!!mine.data?.get(resourceId(s.name))}
      onJoin={() => setJoining(s)}
    />
  );
  const grid = (list: Space[], inMine: boolean) => <div className="grid cols-3">{list.map((s) => card(s, inMine))}</div>;

  function listEmpty(): ReactNode {
    // Nothing here for them and nothing they can start: what it is, and somewhere to go.
    if (!visible.length && !canCreate)
      return (
        <EmptyState
          icon={SpacesIcon}
          boxed
          title={t.spacesPage.noneTitle}
          description={t.spacesPage.noneDesc}
          actions={
            <NextLink href="/chat" className={buttonVariants({ variant: "primary" })}>
              {t.spacesPage.newChat}
            </NextLink>
          }
        />
      );
    if (tab === "mine") {
      const list = nameList(
        types.map((t) => t.plural),
        "and",
      );
      return (
        <EmptyState
          icon={SpacesIcon}
          boxed
          title={t.spacesPage.emptyMineTitle}
          description={list ? t.spacesPage.emptyMineByTypes({ types: list }) : t.spacesPage.emptyMineDesc}
          actions={
            <>
              {canCreate ? (
                <Button variant="primary" onPress={() => openCreate()}>
                  <PlusIcon aria-hidden />
                  {t.spacesPage.create}
                </Button>
              ) : null}
              {useTabs && types[0] ? (
                <NextLink href={`/spaces?tab=${types[0].key}`} className={buttonVariants({ variant: "tertiary" })}>
                  {t.spacesPage.browseType({ types: inSentence(types[0].plural) })}
                </NextLink>
              ) : null}
            </>
          }
        />
      );
    }
    const def = spaceType(tab === OTHER ? "" : tab, settings);
    return (
      <EmptyState
        icon={def.icon}
        boxed
        title={t.spacesPage.emptyType({ types: inSentence(def.plural) })}
        description={def.desc}
        actions={
          canCreate ? (
            <Button variant="primary" onPress={() => openCreate(tab)}>
              <PlusIcon aria-hidden />
              {t.spacesPage.createType({ type: inSentence(def.label) })}
            </Button>
          ) : null
        }
      />
    );
  }

  /**
   * Without tabs: one group needs no heading (the page title already names it) and never an empty box pointing at
   * the list below; two groups get short headings that don't repeat the title. Each card's own action says how to join.
   */
  function sections(): ReactNode {
    const ids = new Set(yours.map((s) => s.name));
    const own = yours.filter(match);
    const others = visible.filter((s) => !ids.has(s.name)).sort(byName).filter(match);
    if (!own.length && !others.length) return <NoMatches what={t.spacesPage.noMatchWhat} onClear={() => setQ("")} />;
    if (!own.length || !others.length) return own.length ? grid(own, true) : grid(others, false);
    return (
      <>
        <Section title={t.spacesPage.yours}>{grid(own, true)}</Section>
        <Section title={t.spacesPage.discover}>{grid(others, false)}</Section>
      </>
    );
  }

  let body: ReactNode;
  if (!all.length) body = listEmpty();
  else if (!useTabs) body = sections();
  else {
    const rows = all.filter(match);
    body = rows.length ? grid(rows, tab === "mine") : <NoMatches what={t.spacesPage.noMatchWhat} onClear={() => setQ("")} />;
  }

  return (
    <Page width="wide">
      <PageHeader
        title={m.nav.spaces}
        actions={
          canCreate ? (
            <Button variant="primary" onPress={() => openCreate(tab === "mine" || tab === OTHER ? undefined : tab)}>
              <PlusIcon aria-hidden />
              {t.spacesPage.create}
            </Button>
          ) : null
        }
      >
        {useTabs ? <SectionTabs items={tabList} active={tab} base={pathname} /> : null}
      </PageHeader>
      {all.length >= TOOLS_MIN || q ? (
        <div className="toolbar">
          <SearchInput value={q} onChange={setQ} placeholder={t.spacesPage.search} />
        </div>
      ) : null}
      <Gate query={spaces} skeleton={<SkeletonCards cards={6} columns="cols-3" />}>
        {body}
      </Gate>
      <CreateSpaceDialog isOpen={!!creating} type={creating?.type} onClose={() => setCreating(null)} />
      <JoinSpaceDialog space={joining} onClose={() => setJoining(null)} />
    </Page>
  );
}

interface SpaceCardProps {
  space: Space;
  type: SpaceTypeDef;
  /** Shown in Mine / Yours: every card is a membership, so only roles that carry responsibility get a chip. */
  inMine: boolean;
  /** The caller manages every space as a workspace admin. */
  manager: boolean;
  requested: boolean;
  onJoin: () => void;
}

/** One space (preview `spaceCard`): the name is the link (stretched over the card); the call to action is a sibling above it. */
function SpaceCard({ space, type, inMine, manager, requested, onJoin }: SpaceCardProps) {
  const t = useMessages(spacesText);
  const role = space.callerRole;
  const mode = joinMode(space, type);
  let cta: ReactNode = null;
  if (role) cta = !inMine || isStaffRole(role) ? <StatusChip label={roleLabel(type, role)} tone={isStaffRole(role) ? "accent" : "default"} size="sm" dot={false} /> : null;
  else if (manager) cta = <StatusChip label={t.spacesPage.manager} tone="accent" size="sm" dot={false} tooltip={t.spacesPage.managerTip} />;
  else if (mode === "enrolled") cta = <span className="sp-card__note">{t.spacesPage.enrolled}</span>;
  else if (mode === "open") cta = <SendRequestCta space={space} />;
  else if (requested) cta = <StatusChip label={t.spacesPage.requested} tone="warning" icon={ClockIcon} size="sm" />;
  else
    cta = (
      <Button size="sm" variant="tertiary" onPress={onJoin}>
        {t.common.requestToJoin}
      </Button>
    );
  return (
    <article className="card card--action sp-card">
      <div className="sp-card__top">
        <SpaceMark space={space} size={40} />
        {/* An untyped space has only the generic "Space" label, which repeats the page title. */}
        {space.spaceType ? <span className="sp-card__type">{type.label}</span> : null}
      </div>
      <div className="stack gap-2">
        <NextLink className="sp-card__name sp-card__link truncate" href={`/space/${resourceId(space.name)}`} translate="no" title={space.displayName}>
          {space.displayName}
        </NextLink>
      </div>
      <div className="sp-card__desc clamp-2" translate={space.description ? "no" : undefined}>
        {space.description || type.desc}
      </div>
      <div className="sp-card__foot">
        <span className="row gap-4">
          <UsersIcon className="i i-sm" aria-hidden />
          {plural(space.memberCount ?? 0, "member")}
        </span>
        {cta ? <span className="sp-card__cta">{cta}</span> : null}
      </div>
    </article>
  );
}

/** Offices: "Send a request" when the space has a request catalog. */
function SendRequestCta({ space }: { space: Space }) {
  const t = useMessages(spacesText);
  const types = useRequestTypes(resourceId(space.name));
  if (!types.data?.length) return null;
  return (
    <NextLink href={`/requests/new?space=${resourceId(space.name)}`} className={buttonVariants({ size: "sm", variant: "tertiary" })}>
      <SendIcon aria-hidden />
      {t.common.sendRequest}
    </NextLink>
  );
}
