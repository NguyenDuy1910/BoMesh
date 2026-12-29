"use client";

import { Button } from "@heroui/react";
import { useRouter, useSearchParams } from "next/navigation";

import { EmptyState, ErrorState, List, Page, PageHeader, Pager, Section, SectionTabs, SkeletonRows } from "@/components/ui";
import { ClipboardIcon, PlusIcon } from "@/components/ui/icons";
import { requestsText } from "@/i18n/messages/requests";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useRequireMember } from "@/modules/auth/gate";
import { literal } from "@/modules/people/model";

import { ACTIONABLE_FILTER, CLOSED_FILTER, OPEN_FILTER } from "../model";
import { useCatalog, useRequestCount, useRequestPages } from "../queries";
import { NoRequestDesk } from "./NoRequestDesk";
import { ButtonLink } from "./parts";
import { QueueView } from "./RequestQueue";
import { RequestRow } from "./RequestRow";

const PAGE = 20;

/** New request: a link for a member; a visitor signs in first, then the form opens. */
function NewRequestButton() {
  const t = useMessages(requestsText);
  const { visitor } = useWorkspace();
  const router = useRouter();
  const requireMember = useRequireMember();
  if (!visitor)
    return (
      <ButtonLink href="/requests/new" variant="primary" icon={PlusIcon}>
        {t.page.newRequest}
      </ButtonLink>
    );
  return (
    <Button variant="primary" onPress={() => requireMember("request", () => router.push("/requests/new"))}>
      <PlusIcon className="i" aria-hidden />
      {t.page.newRequest}
    </Button>
  );
}

/** /requests — My requests and, for staff, the Queue (preview `P.requests`). A visitor has none (nothing is read). */
export function RequestsPage() {
  const m = useMessages();
  const t = useMessages(requestsText);
  const { member, visitor } = useWorkspace();
  const params = useSearchParams();
  const catalog = useCatalog();
  const me = literal(member?.name ?? "");
  const mine = useRequestCount(`requester = ${me}`);
  const mineOpen = useRequestCount(`requester = ${me} AND ${OPEN_FILTER}`);
  const queue = useRequestCount(`requester != ${me}`);
  const waiting = useRequestCount(`requester != ${me} AND ${ACTIONABLE_FILTER}`);
  const overdue = useRequestCount(`requester != ${me} AND ${ACTIONABLE_FILTER} AND overdue = true`);
  const hasQueue = !visitor && ((queue.data ?? 0) > 0 || catalog.staffSpaces.length > 0);
  const asked = params.get("tab");
  const tab = hasQueue ? (asked === "mine" || asked === "queue" ? asked : mine.data || mine.isPending ? "mine" : "queue") : "mine";
  const noDesk = !catalog.isPending && !catalog.isError && !catalog.groups.length;
  // No requests yet: the empty state's New request is the page's one primary action (no second copy in the header).
  const firstRequest = visitor || (tab === "mine" && mine.isSuccess && !mine.data);
  // The queue's filters: the spaces whose requests the caller decides and their request types.
  const staffSpaces = new Set(catalog.staffSpaces.map((s) => s.name));
  const spaceOptions = catalog.staffSpaces.map((s) => ({ value: s.name ?? "", label: s.displayName }));
  const typeOptions = [
    ...catalog.groups.filter((g) => staffSpaces.has(g.space.name)).flatMap((g) => g.types.map((t) => ({ value: t.name ?? "", label: t.displayName }))),
    { value: "question", label: t.question },
  ];

  return (
    // The staff queue is a table and takes the full width; your own requests are a short list in the centred column.
    <Page width={tab === "queue" ? "wide" : "centered"} className="rq-page">
      <PageHeader title={m.nav.requests} actions={firstRequest ? null : <NewRequestButton />}>
        {hasQueue ? (
          <SectionTabs
            base="/requests"
            active={tab}
            items={[
              { id: "mine", label: t.page.mine, count: mineOpen.data || null },
              { id: "queue", label: t.page.queue, count: waiting.data || null, alert: (overdue.data ?? 0) > 0 },
            ]}
          />
        ) : null}
      </PageHeader>
      {visitor ? (
        catalog.isPending ? (
          <SkeletonRows rows={4} />
        ) : (
          <MineView me={me} empty noDesk={noDesk} />
        )
      ) : mine.isError && mine.data === undefined ? (
        <ErrorState error={mine.error} onRetry={() => void mine.refetch()} />
      ) : mine.isPending || (!mine.data && catalog.isPending) ? (
        <SkeletonRows rows={4} />
      ) : tab === "queue" ? (
        <QueueView spaces={spaceOptions} typeOptions={typeOptions} />
      ) : (
        <MineView me={me} empty={!mine.data} noDesk={noDesk} />
      )}
    </Page>
  );
}

function MineView({ me, empty, noDesk }: { me: string; empty: boolean; noDesk: boolean }) {
  const t = useMessages(requestsText);
  if (empty && noDesk) return <NoRequestDesk />;
  if (empty)
    return (
      <EmptyState
        icon={ClipboardIcon}
        boxed
        title={t.page.emptyTitle}
        description={t.page.emptyDesc}
        actions={<NewRequestButton />}
      />
    );
  return (
    <>
      <MineSection title={t.page.needsReply} className="rq-list rq-list--attn" filter={`requester = ${me} AND state = "NEEDS_INFO"`} />
      <MineSection title={t.page.inProgress} className="rq-list" filter={`requester = ${me} AND (state = "OPEN" OR state = "APPROVED")`} />
      <MineSection title={t.closed} className="rq-list" filter={`requester = ${me} AND ${CLOSED_FILTER}`} />
    </>
  );
}

/** One section of your requests, most recently updated first, a server page at a time. */
function MineSection({ title, className, filter }: { title: string; className: string; filter: string }) {
  const pages = useRequestPages(filter, "updateTime desc", PAGE);
  const rows = pages.data?.requests ?? [];
  if (!rows.length) return null;
  return (
    <Section title={title}>
      <List className={className}>
        {rows.map((r) => (
          <RequestRow key={r.name} request={r} />
        ))}
      </List>
      {pages.page > 1 || pages.hasNext ? <Pager page={pages.page} pageSize={PAGE} total={pages.total} pageCount={rows.length} hasNext={pages.hasNext} onPageChange={pages.setPage} /> : null}
    </Section>
  );
}
