"use client";

import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import {
  ClearFilters,
  DataTable,
  EmptyState,
  ErrorState,
  FilterButton,
  NoMatches,
  Pager,
  SearchInput,
  Segmented,
  SkeletonRows,
  toast,
  UserAvatar,
  type DataTableColumn,
  type DataTableSort,
  type FilterOption,
} from "@/components/ui";
import { ArchiveIcon, CheckCircleIcon, UserIcon } from "@/components/ui/icons";
import { requestsText } from "@/i18n/messages/requests";
import { errorMessage, resourceId } from "@/lib/api/client";
import { SEARCH_PAUSE_MS, useDebounced } from "@/lib/debounce";
import { plural, rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { listMemberPage } from "@/modules/people/api";
import { literal, memberSearch } from "@/modules/people/model";
import { useRequestTypes } from "@/modules/spaces/queries";

import { CLOSED_FILTER, OPEN_FILTER, STATUS_FILTER, createdMs, dueMs, isOpen, isOverdue, isQuestion, requestTitle, shortId, type Request, type RequestStatus } from "../model";
import { useBulkAssign, useMemberMap, useRequestPages, useRequestTypeMap, useSpaceMap } from "../queries";
import { RequestStatusChip, SlaText } from "./RequestStatus";

const PAGE = 20;
/** Preview list-tools rule (`needsTools`): search, filters, sorting and selection from 7 items, or while filtering. */
const TOOLS_MIN = 7;
/** People a queue search matches by name (their requests join the title matches). */
const SEARCH_PEOPLE = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Status filter's choices in each view. */
const OPEN_STATUSES: readonly RequestStatus[] = ["submitted", "in_review", "needs_info", "approved"];
const CLOSED_STATUSES: readonly RequestStatus[] = ["completed", "declined", "withdrawn"];

/**
 * A space's request queue for its staff (preview `X.requestQueue`): the same table, SLA, assignee and bulk
 * actions as the Requests Queue tab, scoped to one space. Excludes the caller's own requests.
 */
export function RequestQueue({ space }: { space: string }) {
  const t = useMessages(requestsText);
  const types = useRequestTypes(resourceId(space));
  const typeOptions = (types.data ?? []).map((t) => ({ value: t.name ?? "", label: t.displayName }));
  return <QueueView space={space} typeOptions={[...typeOptions, { value: "question", label: t.question }]} />;
}

/**
 * The one staff queue (preview `queueView`), read a server page at a time. `space`: scoped to one space (its Queue
 * tab); otherwise `spaces` are the Space filter's choices. `typeOptions`: the Type filter's choices.
 */
export function QueueView({ space: scope, spaces: spaceOptions = [], typeOptions }: { space?: string; spaces?: readonly FilterOption[]; typeOptions: readonly FilterOption[] }) {
  const t = useMessages(requestsText);
  const { id: ws, member } = useWorkspace();
  const spaces = useSpaceMap();
  const bulk = useBulkAssign();
  const [view, setView] = useState<"open" | "closed">("open");
  const [q, setQ] = useState("");
  const [space, setSpace] = useState("");
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const needle = useDebounced(q.trim(), SEARCH_PAUSE_MS);

  // A search matches titles and questions, a pasted request ID, and requests filed by people whose name or email matches.
  const people = useQuery({
    queryKey: [ws, "members", "search", memberSearch(needle), SEARCH_PEOPLE],
    queryFn: async () => (await listMemberPage(ws, { filter: memberSearch(needle), orderBy: "displayName", pageSize: SEARCH_PEOPLE })).members ?? [],
    enabled: Boolean(needle),
  });
  const requesters = (people.data ?? []).map((m) => `requester = ${literal(m.name ?? "")}`);
  const byId = UUID.test(needle) ? [`name = ${literal(`workspaces/${ws}/requests/${needle.toLowerCase()}`)}`] : [];
  const search = needle ? `(${[`title = ${literal(`*${needle}*`)}`, `question = ${literal(`*${needle}*`)}`, ...byId, ...requesters].join(" OR ")})` : "";
  const base = [`requester != ${literal(member?.name ?? "")}`, scope && `space = ${literal(scope)}`, view === "closed" ? CLOSED_FILTER : OPEN_FILTER].filter(Boolean).join(" AND ");
  const filter = [
    base,
    space && `space = ${literal(space)}`,
    status && STATUS_FILTER[status as RequestStatus],
    type && (type === "question" ? 'kind = "QUESTION"' : `requestType = ${literal(type)}`),
    search,
  ]
    .filter(Boolean)
    .join(" AND ");
  const ORDER: Record<string, string> = { created: "createTime", due: view === "closed" ? "updateTime" : "dueTime" };
  const orderBy = sort ? `${ORDER[sort.column] ?? "createTime"}${sort.direction === "descending" ? " desc" : ""}` : view === "closed" ? "updateTime desc" : "dueTime";
  const requests = useRequestPages(filter, orderBy, PAGE, { enabled: !needle || !people.isPending });
  const rows = requests.data?.requests ?? [];
  const types = useRequestTypeMap(rows.map((r) => r.requestType));
  const names = useMemberMap(rows.flatMap((r) => [r.requester, r.assignee]));

  const personName = (name: string | undefined) => (name ? names.get(name)?.displayName || t.someone : t.someone);
  // Staff read "Waiting for reply" where the requester reads "Needs your reply".
  const statusOptions = (view === "closed" ? CLOSED_STATUSES : OPEN_STATUSES).map((value) => ({ value, label: value === "needs_info" ? t.chip.waitingReply : t.status[value] }));
  const multiSpace = !scope && spaceOptions.length > 1;
  const filtering = !!(q || space || status || type);
  const known = requests.total ?? (requests.page - 1) * PAGE + rows.length + (requests.hasNext ? 1 : 0);
  const tools = known >= TOOLS_MIN || filtering;
  const clear = () => {
    setQ("");
    setSpace("");
    setStatus("");
    setType("");
  };
  const setPage = (p: number) => {
    requests.setPage(p);
    setSelected(new Set());
  };

  const columns: DataTableColumn<Request>[] = [
    {
      id: "name",
      header: t.requester,
      cell: (r) => (
        <span className="row gap-12">
          <UserAvatar name={personName(r.requester)} size="sm" />
          <span className="stack" style={{ minWidth: 0 }}>
            <span className="cell-title truncate" translate="no">
              {personName(r.requester)}
            </span>
            <span className="cell-sub truncate num">{names.get(r.requester ?? "")?.email ?? ""}</span>
          </span>
        </span>
      ),
    },
    {
      id: "request",
      header: t.queue.request,
      primary: true,
      cell: (r) => {
        const sp = spaces.get(r.space ?? "");
        return (
          <span className="stack rq-cell-req">
            <span className="cell-title rq-clamp" translate={isQuestion(r) || r.title ? "no" : undefined}>
              {requestTitle(r, types.get(r.requestType ?? ""))}
            </span>
            <span className="cell-sub truncate">
              {isQuestion(r) ? t.questionAt({ label: scope ? shortId(r) : (sp?.displayName ?? "") }) : `${multiSpace && sp ? sp.displayName + " · " : ""}${shortId(r)}`}
            </span>
          </span>
        );
      },
    },
    { id: "created", header: t.submitted, sortValue: tools ? createdMs : undefined, hideOnMobile: true, cell: (r) => <span className="rq-nowrap muted">{rel(r.createTime)}</span> },
    { id: "due", header: view === "closed" ? t.closed : t.queue.sla, sortValue: tools ? dueMs : undefined, cell: (r) => <SlaText request={r} /> },
    { id: "status", header: t.queue.status, cell: (r) => <RequestStatusChip request={r} mine={false} space={spaces.get(r.space ?? "")} /> },
    {
      id: "assignee",
      header: t.assignee,
      hideOnMobile: true,
      className: "hide-md",
      cell: (r) =>
        r.assignee ? (
          <span className="row gap-6">
            <UserAvatar name={personName(r.assignee)} size="xs" />
            <span className="truncate" translate="no">
              {r.assignee && r.assignee === member?.name ? t.you : personName(r.assignee)}
            </span>
          </span>
        ) : (
          <span className="muted">{t.queue.unassigned}</span>
        ),
    },
  ];

  const assignToMe = (ids: string[], done: () => void) => {
    const targets = rows.filter((r) => ids.includes(r.name ?? "") && isOpen(r) && r.assignee !== member?.name);
    done();
    if (!targets.length) {
      toast(t.queue.alreadyYours, { tone: "accent" });
      return;
    }
    const before = targets.map((r) => ({ request: resourceId(r.name), assignee: r.assignee ?? null }));
    bulk.mutate(
      targets.map((r) => ({ request: resourceId(r.name), assignee: member?.name ?? "" })),
      {
        onSuccess: () => toast(t.queue.assigned(targets.length), { undo: () => bulk.mutate(before) }),
        onError: (e) => toast(errorMessage(e), { tone: "danger" }),
      },
    );
  };

  const empty =
    view === "closed" ? (
      <EmptyState icon={ArchiveIcon} boxed compact={!!scope} title={t.queue.closedEmptyTitle} description={t.queue.closedEmptyDesc} />
    ) : (
      <EmptyState
        icon={CheckCircleIcon}
        tone="success"
        boxed
        compact={!!scope}
        title={t.queue.emptyTitle}
        description={scope ? t.queue.emptySpaceDesc : t.queue.emptyDesc}
      />
    );

  let body;
  if (requests.isError && !requests.data) body = <ErrorState error={requests.error} onRetry={() => void requests.refetch()} />;
  else if (!requests.data) body = <SkeletonRows rows={4} />;
  else if (!rows.length && requests.page === 1) body = filtering ? <NoMatches what={t.queue.noMatches} onClear={clear} /> : empty;
  else
    body = (
      <DataTable
        label={t.queue.label}
        rows={rows}
        columns={columns}
        getRowId={(r) => r.name ?? ""}
        sort={tools ? sort : null}
        onSortChange={setSort}
        rowHref={(r) => `/requests/${resourceId(r.name)}`}
        rowClassName={(r) => (isOverdue(r) ? "rq-row--over" : undefined)}
        selectedIds={tools && view === "open" ? selected : undefined}
        onSelectionChange={tools && view === "open" ? setSelected : undefined}
        rowLabel={(r) => requestTitle(r, types.get(r.requestType ?? ""))}
        bulkActions={(ids, done) => (
          <Button variant="ghost" size="sm" onPress={() => assignToMe(ids, done)} isPending={bulk.isPending}>
            <UserIcon className="i" aria-hidden />
            {t.assignToMe}
          </Button>
        )}
        footer={<Pager page={requests.page} pageSize={PAGE} total={requests.total} pageCount={rows.length} hasNext={requests.hasNext} onPageChange={setPage} />}
      />
    );

  // The tab counts what waits on you; Open / Closed only switches the view.
  return (
    <>
      <div className="toolbar">
        <Segmented
          label={t.queue.show}
          value={view}
          onChange={(v) => {
            setView(v);
            setStatus("");
            setSelected(new Set());
          }}
          options={[
            { value: "open", label: t.open },
            { value: "closed", label: t.closed },
          ]}
        />
        {tools ? (
          <>
            <SearchInput value={q} onChange={setQ} placeholder={t.queue.search} />
            {multiSpace ? <FilterButton label={t.queue.space} value={space} onChange={setSpace} options={spaceOptions} /> : null}
            <FilterButton label={t.queue.status} value={status} onChange={setStatus} options={statusOptions} />
            {typeOptions.length > 1 ? <FilterButton label={t.queue.type} value={type} onChange={setType} options={typeOptions} /> : null}
            <ClearFilters isActive={!!(space || status || type)} onClear={clear} />
            {filtering && requests.total !== undefined ? <span className="toolbar__end t-sm muted num">{plural(requests.total, "request")}</span> : null}
          </>
        ) : null}
      </div>
      {body}
    </>
  );
}
